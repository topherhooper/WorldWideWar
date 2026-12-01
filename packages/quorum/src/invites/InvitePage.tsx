import { useState } from 'react';
import { Link } from 'react-router';
import type { InviteAnswer, InviteView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { formatWhen } from './when.js';

const CHOICES: { answer: InviteAnswer; label: string }[] = [
  { answer: 'yes', label: "I'm in" },
  { answer: 'maybe', label: 'Maybe' },
  { answer: 'no', label: "Can't" },
];

/** The invitation: what, when, where, your answer, and who is coming. */
export function InvitePage({ initial }: { initial: InviteView }) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const me = view.guests.find((g) => g.uid === view.me);
  const isHost = view.hostUid === view.me;
  const open = view.status === 'open';
  const coming = view.guests.filter((g) => g.answer === 'yes');
  const maybe = view.guests.filter((g) => g.answer === 'maybe');
  const out = view.guests.filter((g) => g.answer === 'no');
  const quiet = view.guests.filter((g) => g.answer === null);

  const answer = async (value: InviteAnswer) => {
    setBusy(true);
    setError(null);
    try {
      setView(await api.answerInvite(view.id, { answer: value }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your answer.');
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
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel.');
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
            <dd>{formatWhen(view.startsAt)}</dd>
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
          <div className="invite-rsvp" role="group" aria-label="Your answer">
            {CHOICES.map((c) => (
              <button
                key={c.answer}
                className={me?.answer === c.answer ? `is-on is-${c.answer}` : ''}
                aria-pressed={me?.answer === c.answer}
                disabled={busy}
                onClick={() => void answer(c.answer)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        {error !== null && <p className="error">{error}</p>}
      </article>

      <section className="panel">
        <h3>
          {coming.length} coming{maybe.length > 0 && <>, {maybe.length} maybe</>}
        </h3>
        {coming.length > 0 && (
          <ul className="invite-guests">
            {coming.map((g) => (
              <li key={g.uid}>{g.name}</li>
            ))}
          </ul>
        )}
        {maybe.length > 0 && <p>Maybe: {maybe.map((g) => g.name).join(', ')}</p>}
        {out.length > 0 && <p className="muted">Can't: {out.map((g) => g.name).join(', ')}</p>}
        {quiet.length > 0 && (
          <p className="muted">No answer yet: {quiet.map((g) => g.name).join(', ')}</p>
        )}
      </section>

      <p>
        <button onClick={() => void share()}>Share</button>
        {shareNote !== null && <span className="muted"> {shareNote}</span>}
        {open && isHost && (
          <>
            {' '}
            <button type="button" className="link" disabled={busy} onClick={() => void cancel()}>
              Cancel it
            </button>
          </>
        )}
      </p>
      <p>
        <Link to="/">Everything</Link>
      </p>
    </main>
  );
}
