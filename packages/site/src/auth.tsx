import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithCustomToken,
  signInWithRedirect,
  signOut as fbSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';

import { disablePush } from './push.js';
import {
  endSharedSession,
  hasSharedSession,
  sharedSessionToken,
  shareSession,
  signedOutElsewhere,
} from './session.js';

const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';

const app = initializeApp(
  useEmulators
    ? { apiKey: 'fake', projectId: 'demo-www', authDomain: 'localhost' }
    : {
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string,
        authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string,
        projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string,
        // FCM's getToken fails without both.
        messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string,
        appId: import.meta.env.VITE_FIREBASE_APP_ID as string,
      },
);

export const firebaseApp = app;
export const auth = getAuth(app);
if (useEmulators) connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });

/** Environments where a popup cannot work and the redirect flow can. */
function popupUnavailable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/operation-not-supported-in-this-environment'
  );
}

/** Google's settings do not list this page's address for the pop-up. */
function originNotListed(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code ?? '';
  return code === 'auth/unauthorized-domain' || code.startsWith('auth/requests-from-referer');
}

/**
 * Set on an app that is not served from the Firebase authDomain (Quorum). The redirect flow
 * cannot work there, because the handshake would cross origins, so a browser with no pop-up
 * is sent to the sign-in page of the app that is, and comes back signed in through the
 * shared cookie. Unset on play, which keeps the redirect flow.
 */
const SIGNIN_HANDOFF = import.meta.env.VITE_SIGNIN_HANDOFF as string | undefined;

function describeAuthError(err: unknown): string {
  const { code, message } = (err as { code?: string; message?: string } | null) ?? {};
  if (code === 'auth/popup-closed-by-user') {
    return 'The sign-in window was closed before finishing — try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error during sign-in — check your connection and try again.';
  }
  return message ?? 'Sign-in failed — try again.';
}

interface AuthState {
  /** undefined = still restoring the session. */
  user: User | null | undefined;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Changes the name friends see, here and on every other topherhooper.com site. */
  rename: (name: string) => Promise<void>;
}

/**
 * Set while a sign-in started here is in flight. It lives in sessionStorage because the
 * redirect flow reloads the page before the new user arrives.
 */
const SIGNING_IN = 'www-signing-in';
function markSigningIn(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(SIGNING_IN, '1');
    else sessionStorage.removeItem(SIGNING_IN);
  } catch {
    // Storage blocked: the worst case is one extra sign-in click.
  }
}
function signingIn(): boolean {
  try {
    return sessionStorage.getItem(SIGNING_IN) === '1';
  } catch {
    return false;
  }
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  // Firebase changes a user in place, so a rename needs its own reason to draw again.
  const [, setRenames] = useState(0);
  useEffect(() => {
    // Signed out here but signed in on another topherhooper.com site (the front page, say):
    // trade the shared cookie for a custom token once, before showing the sign-in card. The
    // hint check means a visitor with no shared session waits on nothing.
    let restoreTried = false;
    return onAuthStateChanged(auth, (next) => {
      if (next === null && !restoreTried && hasSharedSession()) {
        restoreTried = true;
        void sharedSessionToken().then(async (token) => {
          if (token !== null) {
            try {
              await signInWithCustomToken(auth, token);
              return; // the listener fires again with the user
            } catch {
              // fall through to signed out
            }
          }
          setUser(null);
        });
        return;
      }
      // Still signed in here, but signed out on another topherhooper.com site since: follow
      // it, unless this is the sign-in the player just started on this page.
      if (next !== null && !restoreTried && signedOutElsewhere() && !signingIn()) {
        restoreTried = true;
        void fbSignOut(auth);
        return; // the listener fires again with null
      }
      restoreTried = true;
      if (next !== null) {
        markSigningIn(false);
        void shareSession(next);
      }
      setUser(next);
    });
  }, []);

  const value: AuthState = {
    user,
    signIn: async () => {
      const provider = new GoogleAuthProvider();
      markSigningIn(true);
      try {
        await signInWithPopup(auth, provider);
      } catch (err) {
        // Popup-hostile environments (mobile browsers, strict blockers) get
        // the full-page redirect flow instead of a button that does nothing.
        const handoff = SIGNIN_HANDOFF !== undefined && SIGNIN_HANDOFF !== '';
        if (!popupUnavailable(err) && !(handoff && originNotListed(err))) {
          markSigningIn(false);
          throw err;
        }
        if (handoff) {
          markSigningIn(false);
          const back = encodeURIComponent(window.location.href);
          window.location.assign(`${SIGNIN_HANDOFF}/signin?return=${back}`);
          return;
        }
        await signInWithRedirect(auth, provider);
      }
    },
    // A shared phone must stop receiving the previous person's nudges, and signing out
    // here signs out of every topherhooper.com site.
    signOut: async () => {
      await endSharedSession();
      await disablePush().catch(() => undefined);
      await fbSignOut(auth);
    },
    rename: async (name) => {
      const me = auth.currentUser;
      if (me === null) throw new Error('not signed in');
      await updateProfile(me, { displayName: name });
      // The server reads the name out of the ID token, so get one that carries the new name.
      await me.getIdToken(true);
      setRenames((n) => n + 1);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/**
 * The sign-in error line's state, plus the redirect round-trip: a failed redirect lands
 * back on whichever page started it and has to be surfaced like a popup error.
 */
export function useSignInError() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getRedirectResult(auth).catch((err: unknown) => setError(describeAuthError(err)));
  }, []);
  const start = () => {
    setError(null);
    void signIn().catch((err: unknown) => setError(describeAuthError(err)));
  };
  return { error, start };
}

/** The sign-in button, its error line and the chat-app hint, under whatever heading the page brings. */
export function SignInCard({
  error,
  onSignIn,
  children,
}: {
  error: string | null;
  onSignIn: () => void;
  children: ReactNode;
}) {
  return (
    <div className="center-card">
      {children}
      <button onClick={onSignIn}>Sign in with Google</button>
      {error !== null && <p className="error">{error}</p>}
      <p className="muted">
        Opened this link from a chat app? If sign-in fails, open the page in your browser (Safari or
        Chrome) and try again.
      </p>
    </div>
  );
}

/** The sign-in wall. `heading` is what a signed-out visitor reads above the button. */
export function RequireAuth({ children, heading }: { children: ReactNode; heading: ReactNode }) {
  const { user } = useAuth();
  const { error, start } = useSignInError();

  if (user === undefined) return <div className="center-card">Loading…</div>;
  if (user === null) {
    return (
      <SignInCard error={error} onSignIn={start}>
        {heading}
      </SignInCard>
    );
  }
  return <>{children}</>;
}
