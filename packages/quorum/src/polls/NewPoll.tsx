import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { InviteGameView, PastMemberView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { describeGame, lobbyUrl } from '../invites/game.js';
import { Board, dayKey, type Band } from './Board.js';
import { MAX_CANDIDATES, validateNewPoll, type CandidateRow } from './times.js';

/** The three times of day a board offers. A slot is one of these on one day. */
const PARTS: (Band & { start: string; end: string })[] = [
  {
    key: 'morning',
    label: 'Morn',
    hours: '9–12',
    name: 'morning, 9 to 12',
    start: '09:00',
    end: '12:00',
  },
  {
    key: 'afternoon',
    label: 'Aft',
    hours: '1–5',
    name: 'afternoon, 1 to 5',
    start: '13:00',
    end: '17:00',
  },
  {
    key: 'evening',
    label: 'Eve',
    hours: '6–10',
    name: 'evening, 6 to 10',
    start: '18:00',
    end: '22:00',
  },
];
const WEEKS = 3;

export function NewPoll() {
  const navigate = useNavigate();
  // `?game=<id>`: the poll is finding a time for a game the organizer started on Play.
  const gameId = useSearchParams()[0].get('game');
  const [game, setGame] = useState<InviteGameView | null>(null);
  const [title, setTitle] = useState('');
  /** Offered slots, as "YYYY-MM-DD|part". */
  const [offered, setOffered] = useState<Set<string>>(new Set());
  const [week, setWeek] = useState(0);
  const [deadline, setDeadline] = useState('');
  const [past, setPast] = useState<PastMemberView[]>([]);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .pastMembers()
      .then(setPast)
      .catch(() => undefined); // the list is a convenience; the form works without it
  }, []);

  useEffect(() => {
    if (gameId === null) return;
    api
      .gameInvite(gameId)
      .then(({ game: found }) => {
        setGame(found);
        setTitle((t) => (t === '' ? describeGame(found).name : t));
      })
      .catch(() => undefined); // the poll still works; it just is not tied to the game
  }, [gameId]);

  // Seven days at a time, starting tomorrow: today is mostly gone by the time anyone answers.
  const days = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 7 }, (_, i) =>
      dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1 + week * 7 + i)),
    );
  }, [week]);

  const flip = (keys: string[]) =>
    setOffered((s) => {
      const next = new Set(s);
      // A whole row or column: fill it unless it is already full, then clear it.
      const on = !keys.every((k) => next.has(k));
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });

  const submit = async () => {
    const rows: CandidateRow[] = [...offered].map((key) => {
      const [date = '', part] = key.split('|');
      const p = PARTS.find((x) => x.key === part);
      return { date, start: p?.start ?? '', end: p?.end ?? '' };
    });
    if (title.trim() !== '' && rows.length < 2) {
      setError('Tap at least two times on the board.');
      return;
    }
    if (rows.length > MAX_CANDIDATES) {
      setError('That is a lot of times. Offer ' + MAX_CANDIDATES + ' at most.');
      return;
    }
    const result = validateNewPoll({ title, rows, deadline });
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { id } = await api.createPoll({
        title: title.trim(),
        candidates: result.candidates,
        deadlineAt: result.deadlineAt,
        ...(added.size > 0 ? { addUids: [...added] } : {}),
        ...(game !== null ? { forGameId: game.id } : {}),
      });
      await navigate(`/p/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the poll.');
      setBusy(false);
    }
  };

  const first = new Date(`${days[0]}T12:00`);
  const last = new Date(`${days[6]}T12:00`);
  const span = `${first.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${last.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

  return (
    <main>
      <section className="panel">
        <h2>{game !== null ? `Find a time for ${describeGame(game).name}` : 'New poll'}</h2>
        {game !== null && (
          <p className="muted">
            Offer some times and send the link. When one wins, lock it and the invitation is made
            for the game.
          </p>
        )}
        <label className="poll-field">
          What is it for?
          <input
            type="text"
            value={title}
            maxLength={80}
            placeholder="Board games at mine"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <h3>When could it work?</h3>
        <p className="muted">Tap every time you could do. A day or a row fills in one tap.</p>
      </section>

      <Board
        days={days}
        bands={PARTS}
        top={
          <div className="board-pager">
            <button
              type="button"
              aria-label="Earlier week"
              disabled={week === 0}
              onClick={() => setWeek((w) => w - 1)}
            >
              ‹
            </button>
            <strong>{span}</strong>
            <button
              type="button"
              aria-label="Later week"
              disabled={week === WEEKS - 1}
              onClick={() => setWeek((w) => w + 1)}
            >
              ›
            </button>
          </div>
        }
        onDay={(day) => flip(PARTS.map((p) => `${day}|${p.key}`))}
        onBand={(band) => flip(days.map((day) => `${day}|${band.key}`))}
        cell={(day, band) => {
          const key = `${day}|${band.key}`;
          const on = offered.has(key);
          const when = new Date(`${day}T12:00`).toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          });
          return {
            className: on ? 'is-offered' : '',
            label: `${when}, ${band.name}`,
            pressed: on,
            onClick: () => flip([key]),
            content: on ? <span className="board-tick">✓</span> : null,
          };
        }}
      />

      <section className="panel">
        <p className="board-count">
          <strong>
            {offered.size === 0
              ? 'Nothing offered yet'
              : `${offered.size} ${offered.size === 1 ? 'time' : 'times'} offered`}
          </strong>
          {offered.size > MAX_CANDIDATES && (
            <span className="error"> · {MAX_CANDIDATES} at most</span>
          )}
          {offered.size > 0 && (
            <button type="button" className="link" onClick={() => setOffered(new Set())}>
              Clear
            </button>
          )}
        </p>

        <label className="poll-field">
          Answer by (optional)
          <input
            type="datetime-local"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
        </label>

        {past.length > 0 && (
          <fieldset className="poll-field">
            <legend>Add people from past polls</legend>
            {past.map((p) => (
              <label key={p.uid} className="poll-check">
                <input
                  type="checkbox"
                  checked={added.has(p.uid)}
                  onChange={(e) =>
                    setAdded((s) => {
                      const next = new Set(s);
                      if (e.target.checked) next.add(p.uid);
                      else next.delete(p.uid);
                      return next;
                    })
                  }
                />{' '}
                {p.name}
              </label>
            ))}
          </fieldset>
        )}

        {error !== null && <p className="error">{error}</p>}
        <button className="primary" disabled={busy} onClick={() => void submit()}>
          Create poll
        </button>
      </section>
      <p>
        {game !== null ? <a href={lobbyUrl(game)}>Back to the lobby</a> : <Link to="/">Back</Link>}
      </p>
    </main>
  );
}
