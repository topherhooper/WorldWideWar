// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type {
  InviteHostView,
  InvitePublicView,
  PollView,
  InviteGameView,
} from '@www/server/api-types';

const createInvite = vi.fn();
const getPoll = vi.fn();
const hostInvite = vi.fn();
const gameInvite = vi.fn();
let signedIn: { uid: string; displayName: string; email: string } | null = null;

vi.mock('../api.js', () => ({
  api: {
    createInvite: (...a: unknown[]) => createInvite(...a),
    getPoll: (...a: unknown[]) => getPoll(...a),
    hostInvite: (...a: unknown[]) => hostInvite(...a),
    gameInvite: (...a: unknown[]) => gameInvite(...a),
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

/** A quick-time chip's label, as this machine writes that hour. */
const timeChip = (hhmm: string) =>
  new Date(`2000-01-01T${hhmm}`).toLocaleTimeString(undefined, { hour: 'numeric' });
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
    expect(screen.queryByText(/How to play/)).toBeNull();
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
      plus: 0,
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

describe('an invite for a game on Play', () => {
  const GAME: InviteGameView = {
    id: 'g1',
    kind: 'party',
    mode: 'traitor',
    presetId: null,
    name: 'Dinner Party Mystery',
    blurb: 'A whodunit for the whole table.',
    bring: 'Bring a phone.',
    steps: ['The host deals.', 'Before the last candle, the table argues it out and votes.'],
    plan: {
      online: false,
      days: null,
      hours: 3,
      startTime: '18:30',
      takes: 'One evening, over dinner',
      title: 'Mystery dinner',
      noteIdeas: ['Dinner is on us.', 'Come in costume if you like.'],
    },
  };
  /** A map game: apart, a turn a day for ten days. */
  const WAR: InviteGameView = {
    ...GAME,
    kind: 'war',
    mode: null,
    presetId: 'pact',
    name: 'Alliances',
    plan: {
      online: true,
      days: 10,
      hours: null,
      startTime: '09:00',
      takes: 'A couple of minutes a day',
      title: 'Alliances: a 10-day game',
      noteIdeas: ['Play from wherever you are.'],
    },
  };
  const lobby = 'https://play.topherhooper.com/g/g1';

  beforeEach(() => {
    signedIn = null;
    hostInvite.mockReset();
    createInvite.mockReset();
    gameInvite.mockReset();
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says what is being played, and keeps the seat for after an answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ game: GAME }))));
    renderPage();
    expect(await screen.findByText('Dinner Party Mystery')).toBeTruthy();
    expect(screen.getByText('Alice is having people over for a game')).toBeTruthy();
    expect(screen.getByText(/Bring a phone/)).toBeTruthy();
    // The instructions, for a guest: what happens to them, in order.
    expect(screen.getByRole('heading', { name: 'How to play Dinner Party Mystery' })).toBeTruthy();
    expect(screen.getByText(/the table argues it out and votes/)).toBeTruthy();
    expect(screen.getAllByRole('listitem').some((li) => li.textContent === 'The host deals.')).toBe(
      true,
    );
    // Nobody is sent to a sign-in before they have even said whether they are coming.
    expect(screen.queryByRole('link', { name: 'Take my seat' })).toBeNull();
  });

  it('points someone who is coming at their seat, and tells them the way round a sign-in', async () => {
    const you = { name: 'Dana', email: 'dana@test.dev', answer: 'yes' as const };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ game: GAME, you }))));
    renderPage();
    const seat = await screen.findByRole('link', { name: 'Take my seat' });
    expect(seat.getAttribute('href')).toBe(lobby);
    expect(screen.getByText(/Tell Alice: they can seat you on their phone/)).toBeTruthy();
  });

  it('offers no seat to someone who said they cannot come', async () => {
    const you = { name: 'Dana', email: 'dana@test.dev', answer: 'no' as const };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ game: GAME, you }))));
    renderPage();
    await screen.findByText('Dinner Party Mystery');
    expect(screen.queryByRole('link', { name: 'Take my seat' })).toBeNull();
  });

  it('gives the host the way back to the lobby', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    hostInvite.mockResolvedValue({ id: 'i1', fromPollId: null, guests: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite({ game: GAME }))));
    renderPage();
    const open = await screen.findByRole('link', { name: 'Open the lobby' });
    expect(open.getAttribute('href')).toBe(lobby);
  });

  it('made from a lobby, is named for the game and sent with the game attached', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    gameInvite.mockResolvedValue({
      inviteId: null,
      pollId: null,
      seatedNames: [],
      game: { ...GAME, mode: 'together', name: 'Bedtime Mystery' },
    });
    const startsOut = 'Mystery dinner';
    createInvite.mockResolvedValue({ id: 'i9' });
    render(
      <MemoryRouter initialEntries={['/invite?game=g1']}>
        <Routes>
          <Route path="/invite" element={<NewInvite />} />
          <Route path="/i/:id" element={<p>the invite</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByDisplayValue(startsOut)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Invite people to Bedtime Mystery' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the lobby' }).getAttribute('href')).toBe(
      lobby,
    );
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2030-06-01' } });
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    expect(createInvite.mock.calls[0][0]).toMatchObject({
      title: startsOut,
      forGameId: 'g1',
    });
  });

  const builder = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/invite" element={<NewInvite />} />
          <Route path="/i/:id" element={<p>the invite</p>} />
        </Routes>
      </MemoryRouter>,
    );
  const pressed = (name: RegExp) =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';

  it('a dinner game starts the form out as an evening at a place, with an end and ideas for the note', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    gameInvite.mockResolvedValue({ inviteId: null, pollId: null, seatedNames: [], game: GAME });
    createInvite.mockResolvedValue({ id: 'i9' });
    builder('/invite?game=g1');
    expect(await screen.findByDisplayValue('Mystery dinner')).toBeTruthy();
    expect(pressed(/At a place/)).toBe(true);
    expect(pressed(/One time/)).toBe(true);
    expect((screen.getByLabelText('Starts') as HTMLInputElement).value).toBe('18:30');
    // Three hours on from the start.
    expect((screen.getByLabelText('Ends (optional)') as HTMLInputElement).value).toBe('21:30');
    // An idea goes into the note with a tap, and comes out with another.
    fireEvent.click(screen.getByRole('button', { name: /Dinner is on us/ }));
    expect((screen.getByLabelText('Anything else') as HTMLTextAreaElement).value).toBe(
      'Dinner is on us.',
    );
    fireEvent.click(screen.getByRole('button', { name: /Come in costume/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dinner is on us/ }));
    expect((screen.getByLabelText('Anything else') as HTMLTextAreaElement).value).toBe(
      'Come in costume if you like.',
    );
  });

  it('a map game starts the form out online, over its ten days, and sends it that way', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    gameInvite.mockResolvedValue({ inviteId: null, pollId: null, seatedNames: [], game: WAR });
    createInvite.mockResolvedValue({ id: 'i9' });
    builder('/invite?game=g1');
    expect(await screen.findByDisplayValue('Alliances: a 10-day game')).toBeTruthy();
    expect(pressed(/Online/)).toBe(true);
    expect(pressed(/Over several days/)).toBe(true);
    // Online there is no place to name, and over days there is no closing time.
    expect(screen.queryByLabelText('Where')).toBeNull();
    expect(screen.queryByLabelText('Ends (optional)')).toBeNull();
    expect(screen.getByRole('group', { name: 'How many days it runs' }).textContent).toContain(
      '10',
    );
    fireEvent.click(screen.getByRole('button', { name: 'One day more' }));
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2030-06-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    const sent = createInvite.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({
      online: true,
      days: 11,
      takes: 'A couple of minutes a day',
      forGameId: 'g1',
    });
    expect(sent.startsAt).toBe(new Date('2030-06-01T09:00').toISOString());
    expect(sent.where).toBeUndefined();
    expect(sent.endsAt).toBeUndefined();
  });

  it('any invite can be online with a link, which has to be https', async () => {
    signedIn = { uid: 'u-alice', displayName: 'Alice', email: 'alice@test.dev' };
    createInvite.mockResolvedValue({ id: 'i9' });
    builder('/invite');
    fireEvent.change(screen.getByLabelText('What is it?'), { target: { value: 'Book club' } });
    fireEvent.click(screen.getByRole('button', { name: /Online/ }));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2030-06-01' } });
    fireEvent.click(screen.getByRole('button', { name: timeChip('20:00') }));
    fireEvent.change(screen.getByLabelText('A link, if there is one'), {
      target: { value: 'http://meet.example.test/x' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(screen.getByText('The link has to start with https://')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('A link, if there is one'), {
      target: { value: 'https://meet.example.test/x' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    const sent = createInvite.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ online: true, link: 'https://meet.example.test/x' });
    expect(sent.startsAt).toBe(new Date('2030-06-01T20:00').toISOString());
    expect(sent.days).toBeUndefined();
  });

  it('reads as online and over days: no place, the run drawn, and how much time it takes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json(
          invite({
            game: WAR,
            online: true,
            where: '',
            link: 'https://chat.example.test/war',
            days: 10,
            takes: 'A couple of minutes a day',
          }),
        ),
      ),
    );
    renderPage();
    expect(await screen.findByText('Alice is starting a game')).toBeTruthy();
    expect(screen.getByText('from wherever you are')).toBeTruthy();
    expect(screen.getByText('10 days')).toBeTruthy();
    expect(screen.getByText('A couple of minutes a day')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the link' }).getAttribute('href')).toBe(
      'https://chat.example.test/war',
    );
    // The calendar gets the whole run, as days.
    expect(screen.getByRole('link', { name: 'Add to calendar' }).getAttribute('href')).toMatch(
      /dates=\d{8}%2F\d{8}(&|$)/,
    );
    // Apart, nobody is bringing anyone.
    fireEvent.click(screen.getByRole('button', { name: "I'm in" }));
    expect(screen.queryByRole('group', { name: 'How many you are bringing' })).toBeNull();
  });

  it('joining a map game is not called a seat, and has no phone to share', async () => {
    const you = { name: 'Dana', email: 'dana@test.dev', answer: 'yes' as const };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json(invite({ game: WAR, online: true, you }))),
    );
    renderPage();
    const join = await screen.findByRole('link', { name: 'Join the game' });
    expect(join.getAttribute('href')).toBe(lobby);
    expect(screen.queryByText(/seat you on their phone/)).toBeNull();
  });
});

describe('bringing people', () => {
  beforeEach(() => {
    signedIn = null;
    hostInvite.mockReset();
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('a guest says how many they are bringing, and the count is of heads', async () => {
    const answered = invite({
      coming: ['Alice', 'Dana'],
      comingPlus: [0, 2],
      you: { name: 'Dana', email: 'dana@friends.test', answer: 'yes', plus: 2 },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(invite()))
      .mockResolvedValueOnce(json({ token: 'tok-1', invite: answered }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: "I'm in" }));
    const bringing = screen.getByRole('group', { name: 'How many you are bringing' });
    expect(bringing.textContent).toContain('Just me');
    fireEvent.click(screen.getByRole('button', { name: 'One more' }));
    fireEvent.click(screen.getByRole('button', { name: 'One more' }));
    expect(bringing.textContent).toContain('+2');
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Dana' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'dana@friends.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send my answer' }));
    await waitFor(() => expect(screen.getByText("You're in.")).toBeTruthy());
    const [, init] = fetchMock.mock.calls[1] as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ answer: 'yes', plus: 2 });
    // Alice, Dana and Dana's two.
    expect(screen.getByRole('heading', { name: '4 coming, 1 maybe' })).toBeTruthy();
    expect(screen.getByText('+2')).toBeTruthy();
  });

  it('asks nobody who cannot come how many they are bringing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invite())));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: "Can't" }));
    expect(screen.queryByRole('group', { name: 'How many you are bringing' })).toBeNull();
  });
});
