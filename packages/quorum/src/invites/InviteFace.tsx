import type { ReactNode } from 'react';
import type { InviteGameView } from '@www/server/api-types';

import { DayLeaf, daysAway } from '../bits.js';
import { describeGame } from './game.js';
import { formatWhen } from './when.js';

const DAY_MS = 86_400_000;
/** As many day tiles as fit a phone's width; a longer run ends in "+". */
const RUN_SHOWN = 14;

/** A small globe: the place of something that happens apart. */
export const Globe = () => (
  <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9.2" fill="#bfe3ea" stroke="currentColor" strokeWidth="1.8" />
    <path
      d="M3 12h18M12 2.8c3 3 3 15.4 0 18.4M12 2.8c-3 3-3 15.4 0 18.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    />
  </svg>
);

/** A small house: the place of something that happens at somebody's. */
export const House = () => (
  <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 11.5 12 4l8 7.5V20H4z" fill="#f6d9a8" stroke="currentColor" strokeWidth="1.8" />
    <path d="M10 20v-5h4v5" fill="#c2437a" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

/**
 * Something that runs over days, drawn as the days themselves: a tile for each, the first one
 * inked in, so "ten days" is a length you can see and not a number to read.
 */
function Run({ startsAt, days }: { startsAt: string; days: number }) {
  const start = new Date(startsAt);
  const shown = Math.min(days, RUN_SHOWN);
  const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days - 1);
  return (
    <div className="invite-run">
      <ol aria-hidden="true">
        {Array.from({ length: shown }, (_, i) => {
          const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          return (
            <li key={i} className={i === 0 ? 'is-first' : ''}>
              {d.getDate()}
            </li>
          );
        })}
        {days > shown && <li className="is-more">+</li>}
      </ol>
      <p>
        <strong>{days} days</strong>, to{' '}
        {last.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
      </p>
    </div>
  );
}

/**
 * The invitation card itself: who, what, the day as a calendar leaf, when, where and the
 * note. The invite page puts the answer buttons inside it; the new-invite form shows it as
 * what is about to be sent, where a missing time is simply not drawn yet. An invite made
 * from a game on Play also carries a ticket saying what will be played.
 *
 * It bends to what the get-together is. One that happens apart says "online" where the
 * place would be, with its link. One that runs for days draws the days. One that says how
 * much of your time it takes says so, because for a ten-day game that is the first question.
 */
export function InviteFace({
  hostName,
  title,
  startsAt,
  endsAt,
  where,
  note,
  game,
  online = false,
  link = '',
  days = null,
  takes = '',
  children,
}: {
  hostName: string;
  title: string;
  startsAt: string | null;
  endsAt?: string | null;
  where: string;
  note: string;
  game?: InviteGameView | null;
  online?: boolean;
  link?: string;
  days?: number | null;
  takes?: string;
  children?: ReactNode;
}) {
  const played = game != null ? describeGame(game) : null;
  const opener = online
    ? played !== null
      ? 'is starting a game'
      : 'is getting people together'
    : `is having people over${played !== null ? ' for a game' : ''}`;
  return (
    <article className={`invite${online ? ' is-online' : ''}`}>
      <p className="invite-from">
        {hostName} {opener}
      </p>
      <h1>{title}</h1>
      <div className="invite-day">
        <DayLeaf iso={startsAt} big />
        {startsAt !== null && <span className="invite-away">{daysAway(startsAt)}</span>}
      </div>
      {startsAt !== null && days !== null && <Run startsAt={startsAt} days={days} />}
      <dl className="invite-facts">
        {startsAt !== null && (
          <div>
            <dt>{days !== null ? 'Starts' : 'When'}</dt>
            <dd>{formatWhen(startsAt, days !== null ? null : endsAt)}</dd>
          </div>
        )}
        {online ? (
          <div>
            <dt>Where</dt>
            <dd className="invite-online">
              <Globe /> Online
              <small>from wherever you are</small>
            </dd>
          </div>
        ) : (
          where !== '' && (
            <div>
              <dt>Where</dt>
              <dd>{where}</dd>
            </div>
          )
        )}
        {takes !== '' && (
          <div>
            <dt>Takes</dt>
            <dd>{takes}</dd>
          </div>
        )}
      </dl>
      {online && link !== '' && (
        <p>
          <a className="invite-link" href={link} target="_blank" rel="noreferrer">
            Open the link
          </a>
        </p>
      )}
      {note !== '' && <p className="invite-note">{note}</p>}
      {played !== null && (
        <aside className="invite-game" aria-label="The game">
          <span className="invite-game-tag">We&rsquo;re playing</span>
          <strong>{played.name}</strong>
          {played.blurb !== '' && <p>{played.blurb}</p>}
          {played.bring !== '' && <p className="invite-game-bring">{played.bring}</p>}
        </aside>
      )}
      {children}
    </article>
  );
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const dayStamp = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/**
 * A link that opens Google Calendar with this event filled in. Two hours when no end is set;
 * whole days, start to finish, for something that runs over several.
 */
export function calendarLink(e: {
  title: string;
  startsAt: string;
  endsAt: string | null;
  where: string;
  note: string;
  days?: number | null;
  online?: boolean;
  link?: string;
}): string {
  const start = new Date(e.startsAt);
  const end = e.endsAt !== null ? new Date(e.endsAt) : new Date(start.getTime() + 2 * 3_600_000);
  const dates =
    e.days != null
      ? // All-day events end on the morning after their last day.
        `${dayStamp(start)}/${dayStamp(new Date(start.getTime() + e.days * DAY_MS))}`
      : `${stamp(start)}/${stamp(end)}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates });
  const place = e.online === true ? (e.link ?? '') : e.where;
  if (place !== '') q.set('location', place);
  if (e.note !== '') q.set('details', e.note);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
