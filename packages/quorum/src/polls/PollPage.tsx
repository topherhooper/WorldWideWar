import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { PollView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { formatRemaining } from '@www/site/time';
import { useNow } from '@www/site/time';
import { Person } from '../bits.js';
import { describeGame, lobbyUrl } from '../invites/game.js';
import { Board, colourOf, layout } from './Board.js';
import { formatRange } from './times.js';

const REFRESH_MS = 30_000;

export function PollPage({ initial }: { initial: PollView }) {
  const navigate = useNavigate();
  const now = useNow();
  const [view, setView] = useState(initial);
  const mine = view.members.find((m) => m.uid === view.me);
  const open = view.status === 'open';
  const isOrganizer = view.organizerUid === view.me;

  // Marking starts on for someone who has not answered. While it is on, a tap on the board
  // says "I can"; once confirmed, a tap asks the board who can make that time.
  const [editing, setEditing] = useState(mine?.answeredAt === null && open);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<string | null>(null);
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

  const startEditing = () => {
    setDraft(
      new Set(view.candidates.filter((c) => mine?.answers[c.id] === 'yes').map((c) => c.id)),
    );
    setEditing(true);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      // What was not tapped is a no: the board asks only for the times that work.
      const answers = Object.fromEntries(
        view.candidates.map((c) => [c.id, draft.has(c.id) ? ('yes' as const) : ('no' as const)]),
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

  const colour = (uid: string) => colourOf(view.members.findIndex((m) => m.uid === uid));
  const answered = view.members.filter((m) => m.answeredAt !== null);
  const waiting = view.members.filter((m) => m.answeredAt === null);
  // Who can make a time. While marking, your own taps count in place of your saved answer.
  const yesTo = (id: string) =>
    view.members.filter((m) =>
      editing && m.uid === view.me ? draft.has(id) : m.answers[id] === 'yes',
    );
  const noTo = (id: string) => answered.filter((m) => m.answers[id] === 'no');
  // The time most people can make, the earlier one on a tie. Nothing until someone says yes.
  const best = view.candidates.reduce<string | null>((top, c) => {
    const n = yesTo(c.id).length;
    return n > 0 && (top === null || n > yesTo(top).length) ? c.id : top;
  }, null);
  const everyone = (id: string) =>
    view.members.length > 1 && yesTo(id).length === view.members.length;
  const myYes = view.candidates.filter((c) => mine?.answers[c.id] === 'yes').length;

  const grid = layout(view.candidates);
  // What the strip under the board is about: the tapped time, else the locked one, else the best.
  const shownId = picked ?? view.lockedCandidateId ?? best;
  const shown = view.candidates.find((c) => c.id === shownId) ?? null;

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
        {view.game != null && (
          <p className="poll-game">
            <span>For</span> <strong>{describeGame(view.game).name}</strong>
            {describeGame(view.game).blurb !== '' && <> · {describeGame(view.game).blurb}</>}{' '}
            {isOrganizer && <a href={lobbyUrl(view.game)}>Open the lobby</a>}
          </p>
        )}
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

      <Board
        days={grid.days}
        bands={grid.bands}
        top={
          <ul className="board-people" aria-label="Who is on this poll">
            {view.members.map((m) => (
              <li
                key={m.uid}
                className={m.answeredAt === null ? 'is-waiting' : ''}
                style={{ background: colour(m.uid) }}
                title={m.answeredAt === null ? `${m.name} has not answered` : m.name}
              >
                {m.name.trim().charAt(0).toUpperCase()}
              </li>
            ))}
          </ul>
        }
        cell={(day, band) => {
          const c = grid.at(day, band.key);
          if (c === undefined) return null;
          const yes = yesTo(c.id);
          const locked = view.lockedCandidateId === c.id;
          const state = [
            locked || everyone(c.id) ? 'is-lit' : '',
            open && best === c.id ? 'is-best' : '',
            editing && draft.has(c.id) ? 'is-mine' : '',
            !editing && shownId === c.id ? 'is-picked' : '',
          ].join(' ');
          const label = `${formatRange(c.startsAt, c.endsAt)}: ${yes.length} of ${view.members.length} can`;
          return {
            className: state,
            label,
            ...(editing ? { pressed: draft.has(c.id) } : {}),
            onClick: editing
              ? () =>
                  setDraft((d) => {
                    const next = new Set(d);
                    if (next.has(c.id)) next.delete(c.id);
                    else next.add(c.id);
                    return next;
                  })
              : () => setPicked(c.id),
            content: (
              <>
                {yes.map((m) => (
                  <i key={m.uid} style={{ background: colour(m.uid) }} />
                ))}
              </>
            ),
          };
        }}
      />

      {open && (
        <section className="panel">
          <h3>Your answer</h3>
          {editing ? (
            <>
              <p className="muted">Tap every time you can make. Leave the rest.</p>
              <button className="primary" disabled={busy} onClick={() => void confirm()}>
                {draft.size === 0
                  ? 'None of these work'
                  : `I can make ${draft.size === 1 ? 'this one' : `these ${draft.size}`}`}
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
      {!open && error !== null && <p className="error">{error}</p>}

      {shown !== null && !editing && view.status !== 'cancelled' && (
        <section className="panel poll-shown">
          <div className="form-row">
            <h3>{formatRange(shown.startsAt, shown.endsAt)}</h3>
            {view.lockedCandidateId === shown.id && <span className="badge-due">Locked</span>}
            {open && best === shown.id && (
              <span className="badge-best">
                {everyone(shown.id) ? 'Everyone can' : waiting.length > 0 ? 'Best so far' : 'Best'}
              </span>
            )}
          </div>
          <p>
            <strong>{yesTo(shown.id).length} yes</strong>
          </p>
          {yesTo(shown.id).length > 0 && (
            <ul className="people">
              {yesTo(shown.id).map((m) => (
                <li key={m.uid}>
                  <Person name={m.name} colour={colour(m.uid)} />
                </li>
              ))}
            </ul>
          )}
          {noTo(shown.id).length > 0 && (
            <p className="muted">
              No:{' '}
              {noTo(shown.id)
                .map((m) => m.name)
                .join(', ')}
            </p>
          )}
          {open && isOrganizer && (
            <button type="button" className="primary" onClick={() => void lock(shown.id)}>
              Lock this time
            </button>
          )}
          {open && <p className="muted">Tap a time on the board to see who can make it.</p>}
        </section>
      )}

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
