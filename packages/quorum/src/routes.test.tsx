// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => {
  let authCallback: ((user: unknown) => void) | null = null;
  return {
    getAuth: vi.fn(() => ({})),
    connectAuthEmulator: vi.fn(),
    GoogleAuthProvider: class {},
    onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: unknown) => void) => {
      authCallback = cb;
      return () => {};
    }),
    signInWithPopup: vi.fn(),
    signInWithRedirect: vi.fn(),
    getRedirectResult: vi.fn(() => Promise.resolve(null)),
    signOut: vi.fn(),
    __setUser: (user: unknown) => authCallback?.(user),
  };
});
vi.mock('@www/site/push', () => ({
  disablePush: vi.fn(() => Promise.resolve()),
  enablePush: vi.fn(() => Promise.resolve()),
  pushStatus: vi.fn(() => new Promise(() => {})),
}));
vi.mock('./api.js', () => ({
  api: {
    listPolls: vi.fn().mockResolvedValue([]),
    listInvites: vi.fn().mockResolvedValue([]),
    pastMembers: vi.fn().mockResolvedValue([]),
    joinPoll: vi.fn(() => new Promise(() => {})),
  },
  ApiError: class ApiError extends Error {},
}));

const firebaseAuth = await import('firebase/auth');
const setUser = (firebaseAuth as unknown as { __setUser: (u: unknown) => void }).__setUser;
const { AuthProvider } = await import('@www/site/auth');
const { routes } = await import('./routes.js');

const SIGNED_IN = { uid: 'u1', displayName: 'Bob', email: 'bob@test.dev' };

function renderAt(path: string, user: unknown) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
  act(() => setUser(user));
}

const day = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * day).toISOString();

describe('the front page', () => {
  afterEach(cleanup);

  it('sorts by what it asks of you: waiting on you, coming up, still deciding, past', async () => {
    const { api } = await import('./api.js');
    const summary = { memberCount: 3, answeredCount: 1, isOrganizer: false, createdAt: inDays(-1) };
    vi.mocked(api.listPolls).mockResolvedValueOnce([
      {
        ...summary,
        id: 'p1',
        title: 'Hike',
        status: 'open',
        iAnswered: false,
        lockedStartsAt: null,
      },
      {
        ...summary,
        id: 'p2',
        title: 'Film',
        status: 'open',
        iAnswered: true,
        lockedStartsAt: null,
      },
      {
        ...summary,
        id: 'p3',
        title: 'Dinner',
        status: 'locked',
        iAnswered: true,
        lockedStartsAt: inDays(5),
      },
      {
        ...summary,
        id: 'p4',
        title: 'Quiz',
        status: 'open',
        iAnswered: true,
        isOrganizer: true,
        answeredCount: 3,
        lockedStartsAt: null,
      },
    ]);
    const inv = { status: 'open' as const, isHost: false, yesCount: 2 };
    vi.mocked(api.listInvites).mockResolvedValueOnce([
      { ...inv, id: 'i1', title: 'Soup night', startsAt: inDays(3), myAnswer: null },
      { ...inv, id: 'i2', title: 'Picnic', startsAt: inDays(9), myAnswer: 'yes' },
      { ...inv, id: 'i3', title: 'Old party', startsAt: inDays(-4), myAnswer: 'yes' },
    ]);
    renderAt('/', SIGNED_IN);
    const titles = async (heading: string) => {
      const h = await screen.findByRole('heading', { name: heading });
      return [...(h.parentElement as HTMLElement).querySelectorAll('strong')].map(
        (el) => el.textContent,
      );
    };
    expect(await titles('Waiting on you')).toEqual(['Soup night', 'Hike', 'Quiz']);
    expect(await titles('Coming up')).toEqual(['Dinner', 'Picnic']);
    expect(await titles('Still deciding')).toEqual(['Film']);
    expect(screen.getByText('Past (1)')).toBeTruthy();
    expect(screen.getByText('Pick a time')).toBeTruthy();
    expect(screen.queryByText(/calendar probe/i)).toBeNull();
  });
});

describe('routes', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders /new as the new-poll form', async () => {
    renderAt('/new', SIGNED_IN);
    expect(await screen.findByRole('heading', { name: 'New poll' })).toBeTruthy();
  });

  it('puts the list and the new-poll form behind the sign-in card when signed out', async () => {
    for (const path of ['/', '/new']) {
      renderAt(path, null);
      expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeTruthy();
      expect(screen.getByText(/find a time that works/i)).toBeTruthy();
      cleanup();
    }
  });

  it('shows a signed-out friend what they are signing in for, on the poll link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            title: 'Board games',
            organizerName: 'Alice',
            memberCount: 2,
            status: 'open',
          }),
      }),
    );
    renderAt('/p/abc', null);
    expect(await screen.findByText('Alice')).toBeTruthy();
    expect(screen.getByText('Board games')).toBeTruthy();
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith('/api/polls/abc/preview');
  });

  it('says a cancelled or missing poll is gone, signed out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    renderAt('/p/gone', null);
    expect(await screen.findByText(/cancelled or doesn.t exist/i)).toBeTruthy();
  });

  it('names Quorum in the top bar, links to the other sites, and hides the user bar signed out', async () => {
    renderAt('/new', SIGNED_IN);
    expect((await screen.findAllByRole('link', { name: 'Quorum' })).length).toBe(2);
    expect(screen.getByRole('link', { name: 'Play' }).getAttribute('href')).toBe(
      'https://play.topherhooper.com',
    );
    expect(screen.getByRole('link', { name: 'Garden' }).getAttribute('href')).toBe(
      'https://garden.topherhooper.com',
    );
    cleanup();
    renderAt('/p/abc', null);
    await screen.findByRole('button', { name: /sign in with google/i });
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull();
  });
});
