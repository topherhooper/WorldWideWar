import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { GamePlan, InviteGameView, PollView } from '@www/server/api-types';

import { useAuth } from '@www/site/auth';
import { api, ApiError } from '../api.js';
import { describeGame, lobbyUrl } from './game.js';
import { Globe, House, InviteFace } from './InviteFace.js';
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

/** Times people actually start things, so most invites need no clock. */
const QUICK_TIMES = ['10:00', '14:00', '18:00', '19:00', '20:00'];
const timeLabel = (hhmm: string) =>
  new Date(`2000-01-01T${hhmm}`).toLocaleTimeString(undefined, { hour: 'numeric' });

/** "18:30" and 3 hours give "21:30": a suggested end for one sitting. */
function addHours(hhmm: string, hours: number): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const total = (h * 60 + m + Math.round(hours * 60)) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** Lines for the note when no game suggests its own. */
const NOTE_IDEAS = [
  'Bring a snack.',
  'Kids welcome.',
  'Come hungry.',
  'No need to bring anything.',
];
const MIN_DAYS = 2;
const MAX_DAYS = 60;

/**
 * Three ways in. Plain, the host names the time. With `?poll=<id>` it grows out of a poll the
 * host has locked: the time is the poll's and is shown, not asked for, and everyone on the
 * poll becomes a guest. With `?game=<id>` it is for a game the host started on Play: the
 * invitation names the game, and answering it leads a guest to their seat.
 *
 * The form is the shape of the get-together, picked by tapping: at a place or online, one
 * time or over several days. A game starts it out the way that game is played (a dinner at
 * somebody's house, ten days of two-minute turns from anywhere), and every part can still be
 * changed.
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
  const [online, setOnline] = useState(false);
  const [link, setLink] = useState('');
  const [overDays, setOverDays] = useState(false);
  const [days, setDays] = useState(7);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [where, setWhere] = useState('');
  const [takes, setTakes] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Start the form out the way the game is played. The host changes whatever is wrong. */
  const shapeFor = (found: InviteGameView) => {
    const plan = (found as { plan?: GamePlan }).plan;
    setTitle((t) => (t !== '' ? t : (plan?.title ?? describeGame(found).name)));
    if (plan === undefined) return; // a server one deploy behind: the plain form
    setOnline(plan.online);
    setOverDays(plan.days !== null);
    if (plan.days !== null) setDays(plan.days);
    setTime((t) => (t !== '' ? t : plan.startTime));
    if (plan.hours !== null) {
      setEndTime((t) => (t !== '' ? t : addHours(plan.startTime, plan.hours as number)));
    }
    setTakes((t) => (t !== '' ? t : plan.takes));
  };

  useEffect(() => {
    if (pollId === null) return;
    api
      .getPoll(pollId)
      .then((p) => {
        setPoll(p);
        setTitle((t) => (t === '' ? p.title : t));
        // A poll started from a lobby is for that game, and so is the invite made from it.
        if (p.game != null) {
          setGame(p.game);
          shapeFor(p.game);
        }
      })
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Could not load that poll.'),
      );
  }, [pollId]);

  useEffect(() => {
    if (gameId === null) return;
    api
      .gameInvite(gameId)
      .then(({ game: found }) => {
        setGame(found);
        shapeFor(found);
      })
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Could not load that game.'),
      );
  }, [gameId]);

  const locked = poll?.candidates.find((c) => c.id === poll.lockedCandidateId) ?? null;
  const played = game !== null ? describeGame(game) : null;
  const ideas = (game as { plan?: GamePlan } | null)?.plan?.noteIdeas ?? NOTE_IDEAS;

  // What the form holds so far, as the card it will become.
  const typed = date !== '' && time !== '' ? new Date(`${date}T${time}`) : null;
  const typedEnd =
    typed !== null && endTime !== '' && !overDays ? new Date(`${date}T${endTime}`) : null;
  if (typed !== null && typedEnd !== null && typedEnd.getTime() <= typed.getTime()) {
    typedEnd.setDate(typedEnd.getDate() + 1);
  }
  const valid = (d: Date | null) =>
    d !== null && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
  const previewStart = pollId !== null ? (locked?.startsAt ?? null) : valid(typed);
  const previewEnd = pollId !== null ? (locked?.endsAt ?? null) : valid(typedEnd);

  const noteLines = note.split('\n').map((l) => l.trim());
  const toggleIdea = (idea: string) =>
    setNote((n) => {
      const lines = n.split('\n');
      return lines.some((l) => l.trim() === idea)
        ? lines.filter((l) => l.trim() !== idea).join('\n')
        : [...lines.filter((l) => l.trim() !== ''), idea].join('\n');
    });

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
      if (endTime !== '' && !overDays) {
        // Only a time is asked for. One at or before the start means after midnight.
        const end = new Date(`${date}T${endTime}`);
        if (end.getTime() <= when.getTime()) end.setDate(end.getDate() + 1);
        endsAt = end.toISOString();
      }
    }
    if (online && link.trim() !== '' && !/^https:\/\/\S+\.\S+/.test(link.trim())) {
      setError('The link has to start with https://');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { id } = await api.createInvite({
        title: title.trim(),
        note: note.trim(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(online
          ? { online: true, ...(link.trim() !== '' ? { link: link.trim() } : {}) }
          : { where: where.trim() }),
        ...(overDays ? { days } : {}),
        ...(takes.trim() !== '' ? { takes: takes.trim() } : {}),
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
      <section className="panel builder">
        <h2>{played !== null ? `Invite people to ${played.name}` : 'New invite'}</h2>
        {played !== null && (
          <p className="muted">
            Set up the way {played.name} is played. Change anything; the invitation explains the
            game, and everyone who says yes is sent on to join it.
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

        <h3>Where?</h3>
        <div className="pick" role="group" aria-label="Where it happens">
          <button type="button" aria-pressed={!online} onClick={() => setOnline(false)}>
            <House />
            <span>
              <strong>At a place</strong>
              <small>Everyone comes over</small>
            </span>
          </button>
          <button type="button" aria-pressed={online} onClick={() => setOnline(true)}>
            <Globe />
            <span>
              <strong>Online</strong>
              <small>From wherever they are</small>
            </span>
          </button>
        </div>
        {online ? (
          <label className="poll-field">
            A link, if there is one
            <input
              type="url"
              value={link}
              maxLength={300}
              placeholder="https://… a call, a group chat"
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
        ) : (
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
        )}

        <h3>When?</h3>
        <div className="pick" role="group" aria-label="How long it runs">
          <button type="button" aria-pressed={!overDays} onClick={() => setOverDays(false)}>
            <span className="pick-leaf" aria-hidden="true">
              1
            </span>
            <span>
              <strong>One time</strong>
              <small>An evening, an afternoon</small>
            </span>
          </button>
          <button type="button" aria-pressed={overDays} onClick={() => setOverDays(true)}>
            <span className="pick-run" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span>
              <strong>Over several days</strong>
              <small>A little each day</small>
            </span>
          </button>
        </div>
        {pollId !== null && (
          <p>
            <strong>{overDays ? 'Starts' : 'When'}</strong>{' '}
            {locked !== null ? (
              formatWhen(locked.startsAt, overDays ? null : locked.endsAt)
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
              {overDays ? 'First day' : 'Day'}
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="poll-field">
              Starts
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            {!overDays && (
              <label className="poll-field">
                Ends (optional)
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </label>
            )}
          </div>
        )}
        {pollId === null && (
          <div className="quick-days" role="group" aria-label="Quick times">
            {QUICK_TIMES.map((t) => (
              <button
                key={t}
                type="button"
                className={time === t ? 'is-on' : ''}
                aria-pressed={time === t}
                onClick={() => setTime(t)}
              >
                {timeLabel(t)}
              </button>
            ))}
          </div>
        )}
        {overDays && (
          <div className="stepper" role="group" aria-label="How many days it runs">
            <span>Runs for</span>
            <button
              type="button"
              aria-label="One day fewer"
              disabled={days <= MIN_DAYS}
              onClick={() => setDays((d) => Math.max(MIN_DAYS, d - 1))}
            >
              −
            </button>
            <strong aria-live="polite">{days}</strong>
            <button
              type="button"
              aria-label="One day more"
              disabled={days >= MAX_DAYS}
              onClick={() => setDays((d) => Math.min(MAX_DAYS, d + 1))}
            >
              +
            </button>
            <span>days</span>
          </div>
        )}

        <label className="poll-field">
          How much time it takes (optional)
          <input
            type="text"
            value={takes}
            maxLength={80}
            placeholder={overDays ? 'A couple of minutes a day' : 'A couple of hours'}
            onChange={(e) => setTakes(e.target.value)}
          />
        </label>

        <label className="poll-field">
          Anything else
          <textarea
            value={note}
            maxLength={1000}
            rows={3}
            placeholder="Tap an idea below, or write your own."
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="note-ideas" role="group" aria-label="Ideas for the note">
          {ideas.map((idea) => {
            const on = noteLines.includes(idea);
            return (
              <button key={idea} type="button" aria-pressed={on} onClick={() => toggleIdea(idea)}>
                {on ? '✓' : '+'} {idea}
              </button>
            );
          })}
        </div>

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
          online={online}
          link={link.trim()}
          days={overDays ? days : null}
          takes={takes.trim()}
        />
      </div>
      <p>
        {game !== null ? <a href={lobbyUrl(game)}>Back to the lobby</a> : <Link to="/">Back</Link>}
      </p>
    </main>
  );
}
