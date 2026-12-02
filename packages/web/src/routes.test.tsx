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
    listGames: vi.fn().mockResolvedValue([]),
    getPrefs: vi.fn(() => new Promise(() => {})),
  },
  ApiError: class ApiError extends Error {},
}));

const firebaseAuth = await import('firebase/auth');
const setUser = (firebaseAuth as unknown as { __setUser: (u: unknown) => void }).__setUser;
const { AuthProvider } = await import('@www/site/auth');
const { routes } = await import('./routes.js');
const { quorumPath } = await import('./pages/QuorumMoved.js');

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

describe('routes', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('puts every page behind the sign-in card when signed out', async () => {
    for (const path of ['/', '/settings', '/g/abc']) {
      renderAt(path, null);
      expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeTruthy();
      expect(screen.getByText(/games to play with friends/i)).toBeTruthy();
      cleanup();
    }
  });

  it('names the site in the top bar, links to the other sites, and hides the user bar signed out', async () => {
    renderAt('/', SIGNED_IN);
    // the site's name in the title spot, and again among the links between sites
    expect((await screen.findAllByRole('link', { name: 'Play' })).length).toBe(2);
    expect(screen.getByRole('link', { name: 'Quorum' }).getAttribute('href')).toBe(
      'https://quorum.topherhooper.com',
    );
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('href')).toBe(
      'https://topherhooper.com',
    );
    expect(
      screen
        .getAllByRole('link', { name: 'Play' })
        .filter((a) => a.getAttribute('aria-current') === 'page'),
    ).toHaveLength(1);
    expect(screen.getByRole('button', { name: /sign out/i })).toBeTruthy();
    cleanup();
    renderAt('/', null);
    await screen.findByRole('button', { name: /sign in with google/i });
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull();
  });

  it('keeps the game alerts on the account page, at /account and at the old /settings', async () => {
    for (const path of ['/account', '/settings']) {
      renderAt(path, SIGNED_IN);
      expect(await screen.findByRole('heading', { name: 'Game alerts' })).toBeTruthy();
      expect(screen.getByLabelText('What your friends see')).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
      cleanup();
    }
  });

  it('forwards the old poll addresses to Quorum, signed in or not', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    renderAt('/p/abc', null);
    const link = await screen.findByRole('link', { name: /take me there/i });
    expect(link.getAttribute('href')).toBe('https://quorum.topherhooper.com/p/abc');
    expect(replace).toHaveBeenCalledWith('https://quorum.topherhooper.com/p/abc');
    expect(quorumPath('/p')).toBe('/');
    expect(quorumPath('/p/new')).toBe('/new');
    expect(quorumPath('/p/calendar')).toBe('/calendar');
  });
});
