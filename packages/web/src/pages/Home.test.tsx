// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../api.js', () => ({
  api: {
    listGames: vi.fn().mockResolvedValue([]),
    createGame: vi.fn().mockResolvedValue({ id: 'g9' }),
  },
  ApiError: class extends Error {},
}));

const { api } = await import('../api.js');
const { Home } = await import('./Home.js');

describe('Home', () => {
  // No global cleanup is configured, so each render must unmount its own tree or
  // `screen` matches every test's DOM at once.
  afterEach(() => {
    cleanup();
    vi.mocked(api.createGame).mockClear();
  });

  it('creates a game from a preset card', async () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    expect(screen.getByText('Quick Alliances')).toBeDefined();
    expect(screen.getByText('Quick Mind Readers')).toBeDefined();
    fireEvent.click(screen.getByTestId('preset-tiers-v2'));
    expect(vi.mocked(api.createGame)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create a lobby' }));
    await waitFor(() =>
      expect(vi.mocked(api.createGame)).toHaveBeenCalledWith({ presetId: 'tiers-v2' }),
    );
  });

  // The grid maps over PRESETS, so a preset reaches players the moment it is
  // added -- this asserts the one that carries the cooperative mode is actually
  // on the page and sends its own id, since it is the only route to it.
  it('offers Survival, and creates it by preset id', async () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    expect(screen.getByText('Survive Together')).toBeDefined();
    fireEvent.click(screen.getByTestId('preset-survival'));
    expect(vi.mocked(api.createGame)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create a lobby' }));
    await waitFor(() =>
      expect(vi.mocked(api.createGame)).toHaveBeenCalledWith({ presetId: 'survival' }),
    );
  });

  // Restored from #30, which #31 removed along with the standalone service.
  // A button this time, not an anchor: the party creates a game and lands on
  // /g/:id like every other mode, so it needs no route of its own.
  // One render per card: the first click sets `creating`, which disables the
  // whole grid, so a second click in the same tree is correctly a no-op.
  it.each([
    ['dinner-party', 'traitor'],
    ['bedtime-party', 'together'],
  ])('creates the %s from the same grid, on the ordinary link', async (testId, mode) => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId(testId));
    expect(vi.mocked(api.createGame)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create a lobby' }));
    await waitFor(() =>
      expect(vi.mocked(api.createGame)).toHaveBeenCalledWith({ kind: 'party', mode }),
    );
    cleanup();
  });

  it('creates a card game from the same grid', async () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('sacre'));
    expect(vi.mocked(api.createGame)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create a lobby' }));
    await waitFor(() => expect(vi.mocked(api.createGame)).toHaveBeenCalledWith({ kind: 'cards' }));
    cleanup();
  });

  // The grid is scanned, not read in order, so a card has to say what game it
  // is on its own. This one is neither a war nor a party, which is the thing a
  // player most needs to know before clicking it.
  it('says what the card game is without leaning on another card', () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    const text = screen.getByTestId('sacre').textContent ?? '';
    expect(text).toContain('S.A.C.R.E.');
    expect(text).toMatch(/players/i);
    expect(text).not.toMatch(/the same|as above|like the other/i);
    cleanup();
  });

  // Each mode is a separate game, so each card has to stand on its own. The
  // bedtime card used to read "the same tale, but nobody here did it", which
  // names no story at all unless you read the card beside it first.
  it.each(['dinner-party', 'bedtime-party'])(
    'describes %s without leaning on another card',
    (testId) => {
      render(
        <MemoryRouter>
          <Home />
        </MemoryRouter>,
      );
      const text = screen.getByTestId(testId).textContent ?? '';
      expect(text).toContain('Sleeping Beauty');
      expect(text).not.toMatch(/the same|as above|like the other/i);
      cleanup();
    },
  );

  // Rows used to read "Finished", "Finished", "Party — 1 coming": nothing said which game
  // was which, and old games sat on top of live ones.
  it('names each game, puts the one waiting on you first, and folds finished games away', async () => {
    const row = (over: object) => ({
      id: 'g',
      kind: 'war',
      status: 'active',
      playerCount: 4,
      seatsFilled: 4,
      turn: 3,
      deadlineAt: null,
      mySlot: 0,
      myLocked: true,
      presetId: 'pact',
      createdAt: '2026-11-01T00:00:00Z',
      ...over,
    });
    vi.mocked(api.listGames).mockResolvedValueOnce([
      row({ id: 'old', status: 'finished', presetId: 'tiers' }),
      row({ id: 'locked', createdAt: '2026-11-20T00:00:00Z' }),
      row({ id: 'due', myLocked: false, presetId: 'survival' }),
      row({ id: 'party', kind: 'party', status: 'lobby', seatsFilled: 2, presetId: null }),
    ] as never);
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    const links = await screen.findAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/g/due',
      '/g/locked',
      '/g/party',
      '/g/old',
    ]);
    expect(links[0].textContent).toContain('Survive Together');
    expect(links[0].textContent).toContain('orders due');
    expect(links[2].textContent).toContain('Mystery party');
    expect(links[2].textContent).toContain('2 coming');
    const folded = screen.getByText('Finished (1)').closest('details');
    expect(folded?.open).toBe(false);
    expect(folded?.textContent).toContain('Mind Readers');
  });
});
