import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import type {
  InviteAnswer,
  InviteHostView,
  InvitePublicView,
  RsvpInviteResponse,
} from '@www/server/api-types';

import { useAuth } from '@www/site/auth';
import { api } from '../api.js';
import { formatWhen } from './when.js';

const CHOICES: { answer: InviteAnswer; label: string }[] = [
  { answer: 'yes', label: "I'm in" },
  { answer: 'maybe', label: 'Maybe' },
  { answer: 'no', label: "Can't" },
];
const SAID: Record<InviteAnswer, string> = {
  yes: "You're in.",
  maybe: "You're a maybe.",
  no: "You can't make it.",
};

/** The token this browser was given when it answered, kept so it can change that answer. */
const tokenKey = (id: string) => `quorum-invite-${id}`;
/** The name and email last typed here, so the next invite does not ask again. */
const CONTACT_KEY = 'quorum-contact';

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked: the page still works, it just forgets
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // see above
  }
}

/**
 * The invitation, and the page behind every invite link. It is public: anyone with the link
 * reads it and answers with a name and an email. Nobody signs in to come to a party. The
 * host, who is signed in, also sees the contact details people left.
 */
export function InvitePage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [view, setView] = useState<InvitePublicView | 'gone' | 'failed' | null>(null);
  const [host, setHost] = useState<InviteHostView | null>(null);
  const [picked, setPicked] = useState<InviteAnswer | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const token = stored(tokenKey(id));
    // A plain fetch: this page is public, and apiFetch refuses to run signed out.
    fetch(`/api/invites/${encodeURIComponent(id)}/public`, {
      headers: token !== null ? { 'x-invite-token': token } : {},
    })
      .then(async (res) => {
        if (res.status === 404) return 'gone' as const;
        if (!res.ok) return 'failed' as const;
        return (await res.json()) as InvitePublicView;
      })
      .catch(() => 'failed' as const)
      .then((result) => live && setView(result));
    return () => {
      live = false;
    };
  }, [id]);

  // Fill the form from what this browser already knows: its last answer here, what was typed
  // on another invite, or the signed-in account. Never overwrites what is being typed.
  const you = view !== null && typeof view === 'object' ? view.you : null;
  useEffect(() => {
    let saved: { name?: string; email?: string } = {};
    try {
      saved = JSON.parse(stored(CONTACT_KEY) ?? '{}') as typeof saved;
    } catch {
      // not ours, or corrupt: ignore it
    }
    setName((n) => (n !== '' ? n : (you?.name ?? saved.name ?? user?.displayName ?? '')));
    setEmail((e) => (e !== '' ? e : (you?.email ?? saved.email ?? user?.email ?? '')));
  }, [you, user]);

  // The host's extra view. A 403 just means this signed-in person is a guest.
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (uid === null) return;
    let live = true;
    api
      .hostInvite(id)
      .then((h) => live && setHost(h))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [uid, id]);

  if (view === null) return <div className="center-card">Loading…</div>;
  if (view === 'gone') return <div className="center-card">This invite doesn't exist.</div>;
  if (view === 'failed') {
    return <div className="center-card">Couldn't load the invite. Try again in a moment.</div>;
  }

  const open = view.status === 'open';

  const send = async (answer: InviteAnswer) => {
    if (name.trim() === '' || !/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Your name and an email, so the host knows who is coming.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = stored(tokenKey(id));
      const res = await fetch(`/api/invites/${encodeURIComponent(id)}/rsvp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          answer,
          ...(token !== null ? { token } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'Could not save your answer.');
      }
      const saved = (await res.json()) as RsvpInviteResponse;
      store(tokenKey(id), saved.token);
      store(CONTACT_KEY, JSON.stringify({ name: name.trim(), email: email.trim() }));
      setView(saved.invite);
      setPicked(null);
      if (uid !== null) void api.hostInvite(id).then(setHost, () => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your answer.');
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/i/${view.id}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: view.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNote('Link copied.');
    } catch {
      setShareNote(url);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await api.cancelInvite(view.id);
      setView({ ...view, status: 'cancelled' });
    } catch {
      setError('Could not cancel.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main>
      <article className="invite">
        <p className="invite-from">{view.hostName} is having people over</p>
        <h1>{view.title}</h1>
        {!open && <p className="error">This one is cancelled.</p>}
        <dl className="invite-facts">
          <div>
            <dt>When</dt>
            <dd>{formatWhen(view.startsAt, view.endsAt)}</dd>
          </div>
          {view.where !== '' && (
            <div>
              <dt>Where</dt>
              <dd>{view.where}</dd>
            </div>
          )}
        </dl>
        {view.note !== '' && <p className="invite-note">{view.note}</p>}

        {open && (
          <>
            {view.you !== null && picked === null && (
              <p className="invite-said">{SAID[view.you.answer]}</p>
            )}
            <div className="invite-rsvp" role="group" aria-label="Your answer">
              {CHOICES.map((c) => {
                const on = (picked ?? view.you?.answer) === c.answer;
                return (
                  <button
                    key={c.answer}
                    className={on ? `is-on is-${c.answer}` : ''}
                    aria-pressed={on}
                    disabled={busy}
                    onClick={() => setPicked(c.answer)}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
            {picked !== null && (
              <form
                className="invite-contact"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(picked);
                }}
              >
                <label>
                  Your name
                  <input
                    type="text"
                    value={name}
                    maxLength={60}
                    autoComplete="name"
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  Email
                  <input
                    type="email"
                    value={email}
                    maxLength={200}
                    autoComplete="email"
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <button type="submit" className="primary" disabled={busy}>
                  Send my answer
                </button>
                <p className="muted">You'll get an email with the details.</p>
              </form>
            )}
          </>
        )}
        {error !== null && <p className="error">{error}</p>}
      </article>

      <section className="panel">
        <h3>
          {view.coming.length} coming{view.maybe.length > 0 && <>, {view.maybe.length} maybe</>}
        </h3>
        {view.coming.length > 0 && (
          <ul className="invite-guests">
            {view.coming.map((n, i) => (
              <li key={`${n}-${i}`}>{n}</li>
            ))}
          </ul>
        )}
        {view.maybe.length > 0 && <p>Maybe: {view.maybe.join(', ')}</p>}
      </section>

      {host !== null && (
        <section className="panel">
          <h3>Your guest list</h3>
          <p className="muted">Only you see this.</p>
          <ul className="invite-host-list">
            {host.guests.map((g, i) => (
              <li key={`${g.email ?? g.name}-${i}`}>
                <strong>{g.name}</strong>{' '}
                {g.email !== null && <a href={`mailto:${g.email}`}>{g.email}</a>}{' '}
                <span className="muted">
                  {g.answer === null ? 'no answer yet' : g.answer === 'no' ? "can't" : g.answer}
                </span>
              </li>
            ))}
          </ul>
          {open && (
            <button type="button" className="link" disabled={busy} onClick={() => void cancel()}>
              Cancel it
            </button>
          )}
        </section>
      )}

      <p>
        <button onClick={() => void share()}>Share</button>
        {shareNote !== null && <span className="muted"> {shareNote}</span>}
      </p>
      {user !== null && user !== undefined && (
        <p>
          <Link to="/">Back to your invites and polls</Link>
        </p>
      )}
    </main>
  );
}
