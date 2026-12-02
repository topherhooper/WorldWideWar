import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useAuth } from './auth.js';

/** As long as an invite lets a guest's name be (server, invites.ts). */
const MAX_NAME = 60;

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');

/**
 * The account page, the same on every app: who you are signed in as, the name your friends
 * see, and the way out. It sits behind each app's sign-in wall, so there is always a user.
 * `children` are an app's own settings (Play's game alerts) and sit above signing out.
 */
export function AccountPage({ children }: { children?: ReactNode }) {
  const { user, rename, signOut } = useAuth();
  const current = user?.displayName ?? '';
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (user === null || user === undefined) return null;

  const next = name.trim();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (next === '' || next === current) return;
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      await rename(next);
      setName(next);
      setNote('Saved');
    } catch {
      setError('Could not save your name. Try again.');
    }
    setBusy(false);
  };

  return (
    <main className="account">
      <section className="panel account-card">
        <span className="account-face" aria-hidden="true">
          {initials(next !== '' ? next : (user.email ?? '?')) || '?'}
        </span>
        <h2>{next !== '' ? next : 'Your name'}</h2>
        {user.email !== null && <p className="muted">Signed in with Google as {user.email}</p>}

        <form className="account-name" onSubmit={(e) => void save(e)}>
          <label htmlFor="account-name">What your friends see</label>
          <div className="form-row">
            <input
              id="account-name"
              type="text"
              value={name}
              maxLength={MAX_NAME}
              autoComplete="nickname"
              onChange={(e) => {
                setName(e.target.value);
                setNote(null);
              }}
            />
            <button className="primary" disabled={busy || next === '' || next === current}>
              Save
            </button>
            {note !== null && (
              <span className="account-saved" role="status">
                {note}
              </span>
            )}
          </div>
          {error !== null && <p className="error">{error}</p>}
          <p className="muted">Used from now on. Anything you already joined keeps the old name.</p>
        </form>
      </section>

      {children}

      <section className="panel account-out">
        <p>Signing out here signs you out of every topherhooper.com site.</p>
        <button onClick={() => void signOut()}>Sign out</button>
      </section>
      <p>
        <Link to="/">Back</Link>
      </p>
    </main>
  );
}
