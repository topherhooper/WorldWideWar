import type { ReactNode } from 'react';

import { DayLeaf, daysAway } from '../bits.js';
import { formatWhen } from './when.js';

/**
 * The invitation card itself: who, what, the day as a calendar leaf, when, where and the
 * note. The invite page puts the answer buttons inside it; the new-invite form shows it as
 * what is about to be sent, where a missing time is simply not drawn yet.
 */
export function InviteFace({
  hostName,
  title,
  startsAt,
  endsAt,
  where,
  note,
  children,
}: {
  hostName: string;
  title: string;
  startsAt: string | null;
  endsAt?: string | null;
  where: string;
  note: string;
  children?: ReactNode;
}) {
  return (
    <article className="invite">
      <p className="invite-from">{hostName} is having people over</p>
      <h1>{title}</h1>
      <div className="invite-day">
        <DayLeaf iso={startsAt} big />
        {startsAt !== null && <span className="invite-away">{daysAway(startsAt)}</span>}
      </div>
      <dl className="invite-facts">
        {startsAt !== null && (
          <div>
            <dt>When</dt>
            <dd>{formatWhen(startsAt, endsAt)}</dd>
          </div>
        )}
        {where !== '' && (
          <div>
            <dt>Where</dt>
            <dd>{where}</dd>
          </div>
        )}
      </dl>
      {note !== '' && <p className="invite-note">{note}</p>}
      {children}
    </article>
  );
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');

/** A link that opens Google Calendar with this event filled in. Two hours when no end is set. */
export function calendarLink(e: {
  title: string;
  startsAt: string;
  endsAt: string | null;
  where: string;
  note: string;
}): string {
  const start = new Date(e.startsAt);
  const end = e.endsAt !== null ? new Date(e.endsAt) : new Date(start.getTime() + 2 * 3_600_000);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${stamp(start)}/${stamp(end)}`,
  });
  if (e.where !== '') q.set('location', e.where);
  if (e.note !== '') q.set('details', e.note);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
