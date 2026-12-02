// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GameInviteView, InviteGameView, InvitePublicView } from '@www/server/api-types';

const gameInvite = vi.fn();
const invitePublic = vi.fn();
const inviteHost = vi.fn();
vi.mock('./api.js', () => ({
  api: {
    gameInvite: (id: string) => gameInvite(id) as unknown,
    invitePublic: (id: string) => invitePublic(id) as unknown,
    inviteHost: (id: string) => inviteHost(id) as unknown,
  },
}));

const { LobbyInvite } = await import('./LobbyInvite.js');

const GAME: InviteGameView = {
  id: 'g1',
  kind: 'party',
  mode: 'traitor',
  presetId: null,
  name: 'Dinner Party Mystery',
  blurb: 'A whodunit.',
  bring: 'Bring a phone.',
  steps: [],
  plan: {
    online: false,
    days: null,
    hours: 3,
    startTime: '18:30',
    takes: '',
    title: '',
    noteIdeas: [],
  },
};
/** What the lobby is told about getting people there. */
const found = (over: Partial<GameInviteView> = {}): GameInviteView => ({
  inviteId: null,
  pollId: null,
  game: GAME,
  seatedNames: [],
  ...over,
});

const INVITE: InvitePublicView = {
  id: 'inv1',
  title: 'Murder at ours',
  hostName: 'Alice',
  status: 'open',
  startsAt: '2027-01-09T01:00:00.000Z',
  endsAt: null,
  where: 'Our place',
  note: '',
  coming: ['Alice', 'Dana', 'Eve'],
  maybe: ['Finn'],
  game: GAME,
  you: null,
};

describe('the invitation in a lobby', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('offers the host a Quorum invitation for this game when there is none', async () => {
    gameInvite.mockResolvedValue(found());
    render(<LobbyInvite gameId="g1" isHost seated={['Alice']} />);
    const link = await screen.findByRole('link', { name: 'Make the invitation' });
    expect(link.getAttribute('href')).toBe('https://quorum.topherhooper.com/invite?game=g1');
    expect(invitePublic).not.toHaveBeenCalled();
    // Not sure of the day yet: the same game, by way of a poll.
    expect(screen.getByRole('link', { name: /Find a time first/ }).getAttribute('href')).toBe(
      'https://quorum.topherhooper.com/new?game=g1',
    );
  });

  it('says a poll is out, and leads to it, while the day is still being found', async () => {
    gameInvite.mockResolvedValue(found({ pollId: 'p7' }));
    render(<LobbyInvite gameId="g1" isHost seated={['Alice']} />);
    const link = await screen.findByRole('link', { name: 'Open the poll' });
    expect(link.getAttribute('href')).toBe('https://quorum.topherhooper.com/p/p7');
    expect(screen.queryByRole('link', { name: 'Make the invitation' })).toBeNull();
  });

  it("takes the server's word for who has a seat, whatever name they answered with", async () => {
    // Eve answered as "Eve" but sits under her Google name: only the server can tell.
    gameInvite.mockResolvedValue(found({ inviteId: 'inv1', seatedNames: ['Alice', 'Eve'] }));
    invitePublic.mockResolvedValue(INVITE);
    inviteHost.mockResolvedValue({ id: 'inv1', fromPollId: null, guests: [] });
    const onSeatHere = vi.fn();
    render(<LobbyInvite gameId="g1" isHost seated={['Evelyn Park']} onSeatHere={onSeatHere} />);
    await screen.findByText('Murder at ours');
    expect(screen.getAllByText('has a seat')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Seat on my phone' }));
    expect(onSeatHere).toHaveBeenCalledWith('Dana');
  });

  it("stops offering the host's phone once it is full", async () => {
    gameInvite.mockResolvedValue(found({ inviteId: 'inv1', seatedNames: ['Alice'] }));
    invitePublic.mockResolvedValue(INVITE);
    inviteHost.mockResolvedValue({ id: 'inv1', fromPollId: null, guests: [] });
    render(<LobbyInvite gameId="g1" isHost seated={[]} onSeatHere={vi.fn()} seatHereFull />);
    await screen.findByText('Murder at ours');
    expect(screen.queryByRole('button', { name: 'Seat on my phone' })).toBeNull();
    expect(screen.getByText(/already holds as many people as one seat can/)).toBeTruthy();
  });

  it('shows a guest nothing until there is an invitation', async () => {
    gameInvite.mockResolvedValue(found());
    const { container } = render(<LobbyInvite gameId="g1" isHost={false} seated={[]} />);
    await vi.waitFor(() => expect(gameInvite).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('shows who is coming and which of them have a seat', async () => {
    gameInvite.mockResolvedValue(found({ inviteId: 'inv1' }));
    invitePublic.mockResolvedValue(INVITE);
    inviteHost.mockResolvedValue({
      id: 'inv1',
      fromPollId: null,
      guests: [
        { name: 'Alice', email: 'a@test.dev', answer: 'yes' },
        { name: 'Gus', email: 'g@test.dev', answer: null },
      ],
    });
    const onSeatHere = vi.fn();
    render(<LobbyInvite gameId="g1" isHost seated={['alice', 'Dana ']} onSeatHere={onSeatHere} />);

    expect(await screen.findByText('Murder at ours')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open it' }).getAttribute('href')).toBe(
      'https://quorum.topherhooper.com/i/inv1',
    );
    // Names match loosely: the seat was typed by one person, the answer by another.
    expect(screen.getAllByText('has a seat')).toHaveLength(2);
    expect(screen.getAllByText('no seat yet')).toHaveLength(1);
    expect(screen.getByText(/not answered/).textContent).toContain('1');

    // Only someone coming without a seat can be seated on the host's phone.
    const buttons = screen.getAllByRole('button', { name: 'Seat on my phone' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onSeatHere).toHaveBeenCalledWith('Eve');
  });

  it('shows a guest the invitation without asking for the host list', async () => {
    gameInvite.mockResolvedValue(found({ inviteId: 'inv1' }));
    invitePublic.mockResolvedValue(INVITE);
    render(<LobbyInvite gameId="g1" isHost={false} seated={[]} />);
    expect(await screen.findByText('Murder at ours')).toBeTruthy();
    expect(inviteHost).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Seat on my phone' })).toBeNull();
  });
});
