// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { InviteView, PollView } from '@www/server/api-types';

const answerInvite = vi.fn();
const createInvite = vi.fn();
const getPoll = vi.fn();

vi.mock('../api.js', () => ({
  api: {
    answerInvite: (...a: unknown[]) => answerInvite(...a),
    createInvite: (...a: unknown[]) => createInvite(...a),
    getPoll: (...a: unknown[]) => getPoll(...a),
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

const { InvitePage } = await import('./InvitePage.js');
const { NewInvite } = await import('./NewInvite.js');

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();

const invite = (over: Partial<InviteView> = {}): InviteView => ({
  id: 'i1',
  title: 'Game night',
  hostUid: 'u-alice',
  hostName: 'Alice',
  status: 'open',
  startsAt: soon,
  endsAt: null,
  where: 'Our place',
  note: 'Bring a snack.',
  fromPollId: null,
  me: 'u-bob',
  guests: [
    { uid: 'u-alice', name: 'Alice', answer: 'yes' },
    { uid: 'u-bob', name: 'Bob', answer: null },
    { uid: 'u-carol', name: 'Carol', answer: 'no' },
  ],
  ...over,
});

const renderPage = (view: InviteView) =>
  render(
    <MemoryRouter>
      <InvitePage initial={view} />
    </MemoryRouter>,
  );

describe('InvitePage', () => {
  beforeEach(() => {
    answerInvite.mockReset();
    createInvite.mockReset();
    getPoll.mockReset();
  });
  afterEach(cleanup);

  it('reads like an invitation: who, what, where, and who is coming', () => {
    renderPage(invite());
    expect(screen.getByRole('heading', { name: 'Game night' })).toBeTruthy();
    expect(screen.getByText('Alice is having people over')).toBeTruthy();
    expect(screen.getByText('Our place')).toBeTruthy();
    expect(screen.getByText('Bring a snack.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '1 coming' })).toBeTruthy();
    expect(screen.getByText("Can't: Carol")).toBeTruthy();
    expect(screen.getByText('No answer yet: Bob')).toBeTruthy();
  });

  it('one tap answers, and the page shows the new guest list', async () => {
    const view = invite();
    answerInvite.mockResolvedValue({
      ...view,
      guests: view.guests.map((g) => (g.uid === 'u-bob' ? { ...g, answer: 'yes' } : g)),
    });
    renderPage(view);
    fireEvent.click(screen.getByRole('button', { name: "I'm in" }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '2 coming' })).toBeTruthy());
    expect(answerInvite).toHaveBeenCalledWith('i1', { answer: 'yes' });
    expect(screen.getByRole('button', { name: "I'm in" }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('a cancelled invite takes no answers, and only the host can cancel one', () => {
    renderPage(invite({ status: 'cancelled' }));
    expect(screen.getByText('This one is cancelled.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "I'm in" })).toBeNull();
    cleanup();
    renderPage(invite());
    expect(screen.queryByRole('button', { name: 'Cancel it' })).toBeNull();
    cleanup();
    renderPage(invite({ me: 'u-alice' }));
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
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'Our place' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make the invite' }));
    expect(await screen.findByText('the invite')).toBeTruthy();
    const sent = createInvite.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ title: 'Game night', where: 'Our place' });
    expect(sent.startsAt).toBe(new Date('2030-06-01T19:00').toISOString());
    expect(sent.fromPollId).toBeUndefined();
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
