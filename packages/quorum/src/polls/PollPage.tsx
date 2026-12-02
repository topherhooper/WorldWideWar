import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { PollAnswer, PollView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { formatRemaining } from '@www/site/time';
import { useNow } from '@www/site/time';
import { DayLeaf, Person } from '../bits.js';
import { formatHours, formatRange } from './times.js';

const REFRESH_MS = 30_000;

export function PollPage({ initial }: { initial: PollView }) {
  const navigate = useNavigate();
  const now = useNow();
  const [view, setView] = useState(initial);
  const mine = view.members.find((m) => m.uid === view.me);
  const open = view.status === 'open';
  const isOrganizer = view.organizerUid === view.me;

  // Editing starts on for someone who has not answered; a confirmed answer shows "You're in".
  const [editing, setEditing] = useState(mine?.answeredAt === null && open);
  const [draft, setDraft] = useState<Record<string, PollAnswer | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  // No realtime listeners in v1: re-fetch every 30 seconds while the tab is visible.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api
        .getPoll(view.id)
        .then(setView)
        .catch(() => undefined);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [view.id]);

  const allSet = view.candidates.every((c) => draft[c.id] !== undefined);

  const startEditing = () => {
    setDraft({ ...(mine?.answers ?? {}) });
    setEditing(true);
  };

  const confirm = async () => {
    if (!allSet) return;
    setBusy(true);
    setError(null);
    try {
      const answers = Object.fromEntries(
        view.candidates.map((c) => [c.id, draft[c.id] as PollAnswer]),
      );
      setView(await api.answerPoll(view.id, { answers }));
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your answer.');
    }
    setBusy(false);
  };

  const share = async () => {
    const url = `${window.location.origin}/p/${view.id}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: view.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNote('Link copied');
    } catch {
      // A dismissed share sheet rejects; nothing went wrong.
    }
  };

  const lock = async (candidateId: string) => {
    if (!window.confirm('Lock this time? Nobody can change their answer after.')) return;
    setError(null);
    try {
      setView(await api.lockPoll(view.id, { candidateId }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not lock that time.');
    }
  };

  const cancel = async () => {
    if (!window.confirm('Cancel this poll? The link will say it was cancelled.')) return;
    try {
      await api.cancelPoll(view.id);
      await navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel the poll.');
    }
  };

  const nameOf = (uid: string): string => view.members.find((m) => m.uid === uid)?.name ?? '';
  const answeredMembers = view.members.filter((m) => m.answeredAt !== null);
  const waiting = view.members.filter((m) => m.answeredAt === null);
  const yesTo = (id: string) => answeredMembers.filter((m) => m.answers[id] === 'yes');
  // The time most people can make, the earlier one on a tie. Nothing until someone says yes.
  const best = view.candidates.reduce<string | null>((top, c) => {
    const n = yesTo(c.id).length;
    return n > 0 && (top === null || n > yesTo(top).length) ? c.id : top;
  }, null);
  const myYes = view.candidates.filter((c) => mine?.answers[c.id] === 'yes').length;

  return (
    <main>
      <section className="panel">
        <h2>{view.title}</h2>
        <p className="muted">
          asked by {view.organizerName} ·{' '}
          {view.status === 'open' ? 'open' : view.status === 'locked' ? 'locked' : 'cancelled'}
          {open && view.deadlineAt !== null && (
            <> · answer within {formatRemaining(view.deadlineAt, now)}</>
          )}
        </p>
        {view.status === 'locked' && isOrganizer && (
          <p>
            <Link to={`/invite?poll=${view.id}`}>
              <button className="primary">Make the invite</button>
            </Link>
          </p>
        )}
        <button onClick={() => void share()}>Share</button>
        {shareNote !== null && <span className="muted"> {shareNote}</span>}
      </section>

      {open && (
        <section className="panel">
          <h3>Your answer</h3>
          {editing ? (
            <>
              {view.candidates.map((c) => (
                <div className="form-row poll-row" key={c.id}>
                  <span className="poll-when">
                    <DayLeaf iso={c.startsAt} />
                    <span>{formatHours(c.startsAt, c.endsAt)}</span>
                  </span>
                  <span className="seg" role="group" aria-label={formatRange(c.startsAt, c.endsAt)}>
                    {(['yes', 'no'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={draft[c.id] === value}
                        className={draft[c.id] === value ? `is-on is-${value}` : ''}
                        onClick={() => setDraft((d) => ({ ...d, [c.id]: value }))}
                      >
                        {value === 'yes' ? 'Yes' : 'No'}
                      </button>
                    ))}
                  </span>
                </div>
              ))}
              <button className="primary" disabled={!allSet || busy} onClick={() => void confirm()}>
                Confirm
              </button>
            </>
          ) : (
            <p>
              {myYes === 0
                ? 'None of these work for you.'
                : `You can make ${myYes} of ${view.candidates.length}.`}{' '}
              <button type="button" className="link" onClick={startEditing}>
                Change answer
              </button>
            </p>
          )}
          {error !== null && <p className="error">{error}</p>}
        </section>
      )}

      <section className="panel">
        <h3>Results</h3>
        {view.candidates.map((c) => {
          const yes = yesTo(c.id);
          const no = answeredMembers.filter((m) => m.answers[c.id] === 'no');
          const locked = view.lockedCandidateId === c.id;
          const top = open && best === c.id;
          return (
            <div
              className={`poll-result${locked ? ' is-locked' : ''}${top ? ' is-best' : ''}`}
              key={c.id}
            >
              <DayLeaf iso={c.startsAt} />
              <div className="poll-result-body">
                <div className="form-row">
                  <strong title={formatRange(c.startsAt, c.endsAt)}>
                    {formatHours(c.startsAt, c.endsAt)}
                  </strong>
                  {locked && <span className="badge-due">Locked</span>}
                  {top && (
                    <span className="badge-best">
                      {waiting.length > 0 ? 'Best so far' : 'Best'}
                    </span>
                  )}
                </div>
                <div
                  className="tally"
                  role="img"
                  aria-label={`${yes.length} can, ${no.length} cannot, ${waiting.length} not answered`}
                >
                  {yes.map((m) => (
                    <i key={m.uid} className="is-yes" />
                  ))}
                  {no.map((m) => (
                    <i key={m.uid} className="is-no" />
                  ))}
                  {waiting.map((m) => (
                    <i key={m.uid} />
                  ))}
                </div>
                <p>
                  <strong>{yes.length} yes</strong>
                </p>
                {yes.length > 0 && (
                  <ul className="people">
                    {yes.map((m) => (
                      <li key={m.uid}>
                        <Person name={nameOf(m.uid)} />
                      </li>
                    ))}
                  </ul>
                )}
                {no.length > 0 && (
                  <p className="muted">No: {no.map((m) => nameOf(m.uid)).join(', ')}</p>
                )}
                {open && isOrganizer && (
                  <button
                    type="button"
                    className={top ? 'primary' : ''}
                    onClick={() => void lock(c.id)}
                  >
                    Lock this time
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {waiting.length > 0 && view.status !== 'cancelled' && (
        <section className="panel">
          <h3>Waiting on</h3>
          <ul className="people">
            {waiting.map((m) => (
              <li key={m.uid}>
                <Person name={m.name} tone="wait" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {open && isOrganizer && (
        <p>
          <button type="button" className="link" onClick={() => void cancel()}>
            Cancel poll
          </button>
        </p>
      )}
      <p>
        <Link to="/">Back to your invites and polls</Link>
      </p>
    </main>
  );
}
