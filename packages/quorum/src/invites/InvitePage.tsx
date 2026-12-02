import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import type {
  InviteAnswer,
  InviteHostView,
  InvitePublicView,
  RsvpInviteResponse,
} from '@www/server/api-types';

import { useAuth } from '@www/site/auth';
import { moodOf, sceneFor, useMood } from '@www/site/scenes';
import { api } from '../api.js';
import { Person } from '../bits.js';
import { describeGame, lobbyUrl } from './game.js';
import { calendarLink, InviteFace } from './InviteFace.js';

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
  /** How many others this guest is bringing. */
  const [plus, setPlus] = useState(0);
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
    if (you?.plus !== undefined) setPlus(you.plus);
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

  // The page takes the weather of what it invites to: night for a dinner, storm for a war.
  const shown = view !== null && typeof view === 'object' ? view : null;
  useMood(moodOf(sceneFor(shown?.game, shown?.online === true)));

  if (view === null) return <div className="center-card">Loading…</div>;
  if (view === 'gone') return <div className="center-card">This invite doesn't exist.</div>;
  if (view === 'failed') {
    return <div className="center-card">Couldn't load the invite. Try again in a moment.</div>;
  }

  // Over once it started more than six hours ago: still readable, no longer answerable.
  // Something that runs for days is over after its last one.
  const runs = (view.days ?? null) !== null ? (view.days as number) * 86_400_000 : 6 * 3_600_000;
  const over = Date.parse(view.startsAt) < Date.now() - runs;
  const online = view.online === true;
  const plusOf = (i: number) => view.comingPlus?.[i] ?? 0;
  const heads = view.coming.length + view.coming.reduce((sum, _, i) => sum + plusOf(i), 0);
  // A party seats children and grown-ups without a phone on somebody else's; the other
  // games are one account, one seat.
  const isParty = view.game?.kind === 'party';
  const open = view.status === 'open' && !over;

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
          ...(answer !== 'no' && !online ? { plus } : {}),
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

  // One message to everyone still in play, addressed blind so nobody's email is passed around.
  const mailAll =
    host === null
      ? ''
      : (() => {
          const to = host.guests
            .filter((g) => g.answer !== 'no' && g.email !== null)
            .map((g) => g.email);
          return to.length === 0
            ? ''
            : `mailto:?bcc=${encodeURIComponent(to.join(','))}&subject=${encodeURIComponent(view.title)}`;
        })();

  return (
    <main>
      <InviteFace
        hostName={view.hostName}
        title={view.title}
        startsAt={view.startsAt}
        endsAt={view.endsAt}
        where={view.where}
        note={view.note}
        game={view.game ?? null}
        online={online}
        link={view.link ?? ''}
        days={view.days ?? null}
        takes={view.takes ?? ''}
      >
        {view.status !== 'open' && <p className="error">This one is cancelled.</p>}
        {view.status === 'open' && over && <p className="muted">This one has been and gone.</p>}

        {open && (
          <>
            {view.you !== null && picked === null && (
              <p className={`invite-said is-${view.you.answer}`}>
                {SAID[view.you.answer]}
                {view.you.answer === 'yes' && (
                  <span className="burst" aria-hidden="true">
                    {Array.from({ length: 10 }, (_, i) => (
                      <i key={i} style={{ ['--a' as string]: `${i * 36}deg` }} />
                    ))}
                  </span>
                )}
              </p>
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
                {picked !== 'no' && !online && (
                  <div className="stepper" role="group" aria-label="How many you are bringing">
                    <span>Bringing anyone?</span>
                    <button
                      type="button"
                      aria-label="One fewer"
                      disabled={plus <= 0}
                      onClick={() => setPlus((p) => Math.max(0, p - 1))}
                    >
                      −
                    </button>
                    <strong aria-live="polite">{plus === 0 ? 'Just me' : `+${plus}`}</strong>
                    <button
                      type="button"
                      aria-label="One more"
                      disabled={plus >= 8}
                      onClick={() => setPlus((p) => Math.min(8, p + 1))}
                    >
                      +
                    </button>
                  </div>
                )}
                <button type="submit" className="primary" disabled={busy}>
                  Send my answer
                </button>
                <p className="muted">You'll get an email with the details.</p>
              </form>
            )}
          </>
        )}
        {/* The step after "yes" on a game night: a seat at the table, on Play. */}
        {open &&
          view.game != null &&
          (host !== null || (view.you !== null && view.you.answer !== 'no')) && (
            <div className="invite-seat">
              <strong>
                {host !== null
                  ? 'Your lobby'
                  : isParty
                    ? 'One more thing: your seat'
                    : 'One more thing: join the game'}
              </strong>
              <p>
                {host !== null
                  ? 'Seat people, set the pace and start it from the lobby.'
                  : isParty
                    ? `${describeGame(view.game).name} needs to know who is at the table. Take your seat any time before the night; it asks you to sign in with Google once.`
                    : `${describeGame(view.game).name} is played on Play. Join before it starts; it asks you to sign in with Google once.`}
              </p>
              <a className="invite-seat-go" href={lobbyUrl(view.game)}>
                {host !== null ? 'Open the lobby' : isParty ? 'Take my seat' : 'Join the game'}
              </a>
              {host === null && isParty && (
                <p className="muted">
                  No Google account, or bringing kids? Tell {view.hostName}: they can seat you on
                  their phone.
                </p>
              )}
            </div>
          )}
        {error !== null && <p className="error">{error}</p>}
        <p className="invite-acts">
          <button type="button" onClick={() => void share()}>
            {host !== null ? 'Send the link' : 'Share'}
          </button>
          {open && (
            <a href={calendarLink(view)} target="_blank" rel="noreferrer">
              Add to calendar
            </a>
          )}
        </p>
        {shareNote !== null && <p className="muted">{shareNote}</p>}
      </InviteFace>

      {view.game != null && describeGame(view.game).steps.length > 0 && (
        <section className="panel">
          <h3>How to play {describeGame(view.game).name}</h3>
          <ol className="game-steps">
            {describeGame(view.game).steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="muted">Nothing to learn beforehand. Your phone walks you through it.</p>
        </section>
      )}

      <section className="panel">
        <h3>
          {heads} coming{view.maybe.length > 0 && <>, {view.maybe.length} maybe</>}
        </h3>
        {view.coming.length + view.maybe.length === 0 ? (
          <p className="muted">Nobody yet. Be the first.</p>
        ) : (
          <ul className="people">
            {view.coming.map((n, i) => (
              <li key={`${n}-${i}`}>
                <Person name={n} />
                {plusOf(i) > 0 && <span className="plus-badge">+{plusOf(i)}</span>}
              </li>
            ))}
            {view.maybe.map((n, i) => (
              <li key={`maybe-${n}-${i}`}>
                <Person name={n} tone="maybe" />
              </li>
            ))}
          </ul>
        )}
      </section>

      {host !== null && (
        <section className="panel">
          <h3>Your guest list</h3>
          <p className="muted">Only you see this.</p>
          <ul className="invite-host-list">
            {host.guests.map((g, i) => (
              <li key={`${g.email ?? g.name}-${i}`}>
                <span className={`answer-pill is-${g.answer ?? 'wait'}`}>
                  {g.answer === null
                    ? 'no answer'
                    : g.answer === 'no'
                      ? "can't"
                      : g.answer === 'yes'
                        ? 'in'
                        : 'maybe'}
                </span>
                <strong>{g.name}</strong>
                {(g.plus ?? 0) > 0 && <span className="plus-badge">+{g.plus}</span>}
                {g.email !== null && <a href={`mailto:${g.email}`}>{g.email}</a>}
              </li>
            ))}
          </ul>
          {mailAll !== '' && (
            <p>
              <a href={mailAll}>Email everyone who hasn't said no</a>
            </p>
          )}
          {open && (
            <button type="button" className="link" disabled={busy} onClick={() => void cancel()}>
              Cancel it
            </button>
          )}
        </section>
      )}

      {user !== null && user !== undefined && (
        <p>
          <Link to="/">Back to your invites and polls</Link>
        </p>
      )}
    </main>
  );
}
