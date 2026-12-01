import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { PollView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { formatWhen } from './when.js';

/**
 * Two ways in. Plain, the host names the time. With `?poll=<id>` it grows out of a poll the
 * host has locked: the time is the poll's and is shown, not asked for, and everyone on the
 * poll becomes a guest.
 */
export function NewInvite() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const pollId = params.get('poll');
  const [poll, setPoll] = useState<PollView | null>(null);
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

  const locked = poll?.candidates.find((c) => c.id === poll.lockedCandidateId) ?? null;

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
        <h2>New invite</h2>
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
        {pollId !== null ? (
          <p>
            <strong>When</strong>{' '}
            {locked !== null ? (
              formatWhen(locked.startsAt, locked.endsAt)
            ) : (
              <span className="muted">…</span>
            )}{' '}
            <span className="muted">(the time you locked)</span>
          </p>
        ) : (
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
      <p>
        <Link to="/">Back</Link>
      </p>
    </main>
  );
}
