import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { InviteGameView, PollView } from '@www/server/api-types';

import { useAuth } from '@www/site/auth';
import { api, ApiError } from '../api.js';
import { describeGame, lobbyUrl } from './game.js';
import { InviteFace } from './InviteFace.js';
import { formatWhen } from './when.js';

const pad = (n: number) => String(n).padStart(2, '0');
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The next Friday, Saturday and Sunday, and the Saturday after: when most things happen. */
function quickDays(now: Date = new Date()): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (let ahead = 1; out.length < 4 && ahead < 21; ahead++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
    const dow = d.getDay();
    if (out.length < 3 ? dow === 5 || dow === 6 || dow === 0 : dow === 6) {
      out.push({
        value: dateValue(d),
        label: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
      });
    }
  }
  return out;
}

/**
 * Two ways in. Plain, the host names the time. With `?poll=<id>` it grows out of a poll the
 * host has locked: the time is the poll's and is shown, not asked for, and everyone on the
 * poll becomes a guest. With `?game=<id>` it is for a game the host started on Play: the
 * invitation names the game, and answering it leads a guest to their seat.
 */
export function NewInvite() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const pollId = params.get('poll');
  const gameId = params.get('game');
  const [poll, setPoll] = useState<PollView | null>(null);
  const [game, setGame] = useState<InviteGameView | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [where, setWhere] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pollId === null) return;
    api
      .getPoll(pollId)
      .then((p) => {
        setPoll(p);
        setTitle((t) => (t === '' ? p.title : t));
      })
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Could not load that poll.'),
      );
  }, [pollId]);

  useEffect(() => {
    if (gameId === null) return;
    api
      .getGame(gameId)
      .then((g) => {
        const found: InviteGameView = {
          id: g.id,
          kind: g.kind,
          mode: g.kind === 'party' ? g.party.mode : null,
          presetId: g.kind === 'war' ? g.presetId : null,
        };
        setGame(found);
        // A name worth sending, which the host can still change.
        setTitle((t) => (t === '' ? describeGame(found).name : t));
      })
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Could not load that game.'),
      );
  }, [gameId]);

  const locked = poll?.candidates.find((c) => c.id === poll.lockedCandidateId) ?? null;
  const played = game !== null ? describeGame(game) : null;

  // What the form holds so far, as the card it will become.
  const typed = date !== '' && time !== '' ? new Date(`${date}T${time}`) : null;
  const typedEnd = typed !== null && endTime !== '' ? new Date(`${date}T${endTime}`) : null;
  if (typed !== null && typedEnd !== null && typedEnd.getTime() <= typed.getTime()) {
    typedEnd.setDate(typedEnd.getDate() + 1);
  }
  const valid = (d: Date | null) =>
    d !== null && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
  const previewStart = pollId !== null ? (locked?.startsAt ?? null) : valid(typed);
  const previewEnd = pollId !== null ? (locked?.endsAt ?? null) : valid(typedEnd);

  const submit = async () => {
    if (title.trim() === '') {
      setError('Give it a name.');
      return;
    }
    let startsAt: string | undefined;
    let endsAt: string | undefined;
    if (pollId === null) {
      const when = new Date(`${date}T${time}`);
      if (date === '' || time === '' || Number.isNaN(when.getTime())) {
        setError('Pick a day and a time.');
        return;
      }
      startsAt = when.toISOString();
      if (endTime !== '') {
        // Only a time is asked for. One at or before the start means after midnight.
        const end = new Date(`${date}T${endTime}`);
        if (end.getTime() <= when.getTime()) end.setDate(end.getDate() + 1);
        endsAt = end.toISOString();
      }
    }
    setError(null);
    setBusy(true);
    try {
      const { id } = await api.createInvite({
        title: title.trim(),
        where: where.trim(),
        note: note.trim(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(gameId !== null ? { forGameId: gameId } : {}),
        ...(pollId !== null
          ? { fromPollId: pollId }
          : { startsAt: startsAt as string, ...(endsAt !== undefined ? { endsAt } : {}) }),
      });
      await navigate(`/i/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not make the invite.');
      setBusy(false);
    }
  };

  return (
    <main>
      <section className="panel">
        <h2>{played !== null ? `Invite people to ${played.name}` : 'New invite'}</h2>
        {played !== null && (
          <p className="muted">
            Say when and where. The invitation explains the game, and everyone who says yes is
            pointed to their seat.
          </p>
        )}
        <label className="poll-field">
          What is it?
          <input
            type="text"
            value={title}
            maxLength={80}
            placeholder="Game night"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {pollId !== null && (
          <p>
            <strong>When</strong>{' '}
            {locked !== null ? (
              formatWhen(locked.startsAt, locked.endsAt)
            ) : (
              <span className="muted">…</span>
            )}{' '}
            <span className="muted">(the time you locked)</span>
          </p>
        )}
        {pollId === null && (
          <div className="quick-days" role="group" aria-label="Quick days">
            {quickDays().map((q) => (
              <button
                key={q.value}
                type="button"
                className={date === q.value ? 'is-on' : ''}
                aria-pressed={date === q.value}
                onClick={() => {
                  setDate(q.value);
                  setTime((t) => (t === '' ? '19:00' : t));
                }}
              >
                {q.label}
              </button>
            ))}
          </div>
        )}
        {pollId === null && (
          <div className="form-row">
            <label className="poll-field">
              Day
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="poll-field">
              Starts
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <label className="poll-field">
              Ends (optional)
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </label>
          </div>
        )}
        <label className="poll-field">
          Where
          <input
            type="text"
            value={where}
            maxLength={200}
            placeholder="Our place"
            onChange={(e) => setWhere(e.target.value)}
          />
        </label>
        <label className="poll-field">
          Anything else
          <textarea
            value={note}
            maxLength={1000}
            rows={3}
            placeholder="Bring a snack."
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {poll !== null && (
          <p className="muted">
            Everyone on the poll is invited. Whoever said yes to that time is already down as
            coming.
          </p>
        )}
        {error !== null && <p className="error">{error}</p>}
        <button className="primary" disabled={busy} onClick={() => void submit()}>
          Make the invite
        </button>
      </section>
      <p className="preview-label">What they'll open</p>
      <div className="invite-preview" aria-hidden="true">
        <InviteFace
          hostName={user?.displayName ?? 'Someone'}
          title={title.trim() === '' ? 'Game night' : title}
          startsAt={previewStart}
          endsAt={previewEnd}
          where={where}
          note={note}
          game={game}
        />
      </div>
      <p>
        {game !== null ? <a href={lobbyUrl(game)}>Back to the lobby</a> : <Link to="/">Back</Link>}
      </p>
    </main>
  );
}
