// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { InviteHostView, InvitePublicView, PollView } from '@www/server/api-types';

const createInvite = vi.fn();
const getPoll = vi.fn();
const hostInvite = vi.fn();
let signedIn: { uid: string; displayName: string; email: string } | null = null;

vi.mock('../api.js', () => ({
  api: {
    createInvite: (...a: unknown[]) => createInvite(...a),
    getPoll: (...a: unknown[]) => getPoll(...a),
    hostInvite: (...a: unknown[]) => hostInvite(...a),
    cancelInvite: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock('@www/site/auth', () => ({ useAuth: () => ({ user: signedIn }) }));

const { InvitePage } = await import('./InvitePage.js');
const { NewInvite } = await import('./NewInvite.js');

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();

const invite = (over: Partial<InvitePublicView> = {}): InvitePublicView => ({
  id: 'i1',
  title: 'Game night',
  hostName: 'Alice',
  status: 'open',
  startsAt: soon,
  endsAt: null,
  where: 'Our place',
  note: 'Bring a snack.',
  coming: ['Alice'],
  maybe: ['Jo'],
  you: null,
  ...over,
});

const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: () => Promise.resolve(body),
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/i/i1']}>
      <Routes>
        <Route path="/i/:id" element={<InvitePage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('InvitePage', () => {
  beforeEach(() => {
    signedIn = null;
    hostInvite.mockReset();
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('is readable by someone who is not signed in: who, what, when, where, who is coming', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(invite()));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Game night' })).toBeTruthy();
    expect(screen.getByText('Alice is having people over')).toBeTruthy();
    expect(screen.getByText('Our place')).toBeTruthy();
    expect(screen.getByText('Bring a snack.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '1 coming, 1 maybe' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/invites/i1/public', { headers: {} });
    expect(hostInvite).not.toHaveBeenCalled();
    expect(screen.queryByText('Your guest list')).toBeNull();
  });

  it('an answer asks for a name and an email, sends them, and remembers the browser', async () => {
    const after = invite({
      coming: ['Alice', 'Dana'],
      you: { name: 'Dana', email: 'dana@friends.test', answer: 'yes' },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(invite()))
      .mockResolvedValueOnce(json({ token: 'tok-1', invite: after }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: "I'm in" }));
    // no contact details yet: it says what it needs and sends nothing
    fireEvent.click(screen.getByRole('button', { name: 'Send my answer' }));
    expect(screen.getByText(/your name and an email/i)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Dana' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'dana@friends.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send my answer' }));
    await waitFor(() => expect(screen.getByText("You're in.")).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[1] as [string, { method: string; body: string }];
    expect(url).toBe('/api/invites/i1/rsvp');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      name: 'Dana',
      email: 'dana@friends.test',
      answer: 'yes',
    });
    expect(screen.getByRole('heading', { name: '2 coming, 1 maybe' })).toBeTruthy();
    expect(localStorage.getItem('quorum-invite-i1')).toBe('tok-1');
  });

  it('coming back, the browser is shown its own answer and changes it with its token', async () => {
    localStorage.setItem('quorum-invite-i1', 'tok-1');
    const mine = { name: 'Dana', email: 'dana@friends.test', answer: 'yes' as const };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(invite({ coming: ['Alice', 'Dana'], you: mine })))
      .mockResolvedValueOnce(
        json({ token: 'tok-2', invite: invite({ you: { ...mine, answer: 'no' } }) }),
      );
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    expect(await screen.findByText("You're in.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/invites/i1/public', {
      headers: { 'x-invite-token': 'tok-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Can't" }));
    // already knows who they are
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('Dana');
    fireEvent.click(screen.getByRole('button', { name: 'Send my answer' }));
    await waitFor(() => expect(screen.getByText("You can't make it.")).toBeTruthy());
    const init = fetchMock.mock.calls[1][1] as { body: string };
    expect(JSON.parse(init.body)).toMatchObject({ answer: 'no', token: 'tok-1' });
    expect(localStorage.getItem('quorum-invite-i1')).toBe('tok-2');
  });

  it('shows when it ends, if the host said', async () => {
    const start = new Date('2030-06-01T19:00');
    const end = new Date('2030-06-01T22:30');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json(invite({ startsAt: start.toISOString(), endsAt: end.toISOString() })),
        ),
    );
    renderPage();
    await screen.findByRole('heading', { name: 'Game night' });
    const time = (d: Date) =>
      d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    expect(screen.getByText(new RegExp(`at ${time(start)} to ${time(end)}$`))).toBeTruthy();
  });

  it('one that has been and gone says so and takes no answers', async () => {
    const past = new Date(Date.now() - 2 * 86_400_000).toISOString();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ startsAt: past }))));
    renderPage();
    expect(await screen.findByText('This one has been and gone.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "I'm in" })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add to calendar' })).toBeNull();
  });

  it('offers the event to a calendar, two hours long when no end was given', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite())));
    renderPage();
    const link = await screen.findByRole('link', { name: 'Add to calendar' });
    const q = new URL(link.getAttribute('href') as string).searchParams;
    expect(q.get('text')).toBe('Game night');
    expect(q.get('location')).toBe('Our place');
    const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
    const start = Date.parse(soon);
    expect(q.get('dates')).toBe(`${stamp(start)}/${stamp(start + 2 * 3_600_000)}`);
  });

  it('a cancelled invite still reads and takes no answers; a missing one says so', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ status: 'cancelled' }))));
    renderPage();
    expect(await screen.findByText('This one is cancelled.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "I'm in" })).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 404)));
    renderPage();
    expect(await screen.findByText("This invite doesn't exist.")).toBeTruthy();
  });

  it('the signed-in host also sees the contact details people left, and can cancel', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    const guests: InviteHostView = {
      id: 'i1',
      fromPollId: null,
      guests: [
        { name: 'Alice', email: 'alice@test.dev', answer: 'yes' },
        { name: 'Dana', email: 'dana@friends.test', answer: 'maybe' },
      ],
    };
    hostInvite.mockResolvedValue(guests);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite())));
    renderPage();
    expect(await screen.findByText('Your guest list')).toBeTruthy();
    const all = screen.getByRole('link', { name: /Email everyone/ }).getAttribute('href');
    expect(all).toMatch(/^mailto:\?bcc=/);
    expect(decodeURIComponent(all as string)).toContain('dana@friends.test');
    expect(screen.getByRole('link', { name: 'dana@friends.test' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel it' })).toBeTruthy();
  });
});

describe('NewInvite', () => {
  beforeEach(() => {
    createInvite.mockReset();
    getPoll.mockReset();
  });
  afterEach(cleanup);

  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/invite" element={<NewInvite />} />
          <Route path="/i/:id" element={<p>the invite</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it('asks for a day and a time when the host already knows them', async () => {
    createInvite.mockResolvedValue({ id: 'i9' });
    renderAt('/invite');
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(screen.getByText('Give it a name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('What is it?'), { target: { value: 'Game night' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(screen.getByText('Pick a day and a time.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2030-06-01' } });
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'Our place' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    const sent = createInvite.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ title: 'Game night', where: 'Our place' });
    expect(sent.startsAt).toBe(new Date('2030-06-01T19:00').toISOString());
    expect(sent.endsAt).toBeUndefined(); // the end is optional, and left out when not given
    expect(sent.fromPollId).toBeUndefined();
  });

  it('takes an optional end time, and reads one before the start as after midnight', async () => {
    createInvite.mockResolvedValue({ id: 'i9' });
    const fill = (end: string) => {
      renderAt('/invite');
      fireEvent.change(screen.getByLabelText('What is it?'), { target: { value: 'Game night' } });
      fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2030-06-01' } });
      fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '19:00' } });
      fireEvent.change(screen.getByLabelText('Ends (optional)'), { target: { value: end } });
      fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    };
    fill('22:30');
    expect(await screen.findByText('the invite')).toBeTruthy();
    expect((createInvite.mock.calls[0][0] as { endsAt: string }).endsAt).toBe(
      new Date('2030-06-01T22:30').toISOString(),
    );
    cleanup();
    fill('01:00');
    expect(await screen.findByText('the invite')).toBeTruthy();
    expect((createInvite.mock.calls[1][0] as { endsAt: string }).endsAt).toBe(
      new Date('2030-06-02T01:00').toISOString(),
    );
  });

  it('from a locked poll, shows the locked time and sends only the poll', async () => {
    const poll: PollView = {
      id: 'p1',
      title: 'Board games',
      organizerUid: 'u-alice',
      organizerName: 'Alice',
      status: 'locked',
      candidates: [{ id: 'c1', startsAt: soon, endsAt: soon }],
      deadlineAt: null,
      lockedCandidateId: 'c1',
      members: [],
      me: 'u-alice',
    };
    getPoll.mockResolvedValue(poll);
    createInvite.mockResolvedValue({ id: 'i9' });
    renderAt('/invite?poll=p1');
    expect(await screen.findByDisplayValue('Board games')).toBeTruthy();
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect(screen.getByText('(the time you locked)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    const sent = createInvite.mock.calls[0][0] as Record<string, unknown>;
    expect(sent.fromPollId).toBe('p1');
    expect(sent.startsAt).toBeUndefined();
  });
});
