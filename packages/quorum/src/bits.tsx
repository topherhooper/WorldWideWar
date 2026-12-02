/** The small drawn things Quorum's pages share: a calendar leaf, a face, a row of dots. */

const DAY_MS = 86_400_000;

/** A tear-off calendar leaf for a day. Without a day it is the leaf of a date not yet picked. */
export function DayLeaf({ iso, big = false }: { iso: string | null; big?: boolean }) {
  const cls = `leaf${big ? ' is-big' : ''}`;
  if (iso === null) {
    return (
      <span className={`${cls} is-open`} aria-hidden="true">
        <span className="leaf-month">When</span>
        <span className="leaf-day">?</span>
        <span className="leaf-week">to pick</span>
      </span>
    );
  }
  const d = new Date(iso);
  return (
    <time className={cls} dateTime={iso} aria-hidden="true">
      <span className="leaf-month">{d.toLocaleDateString(undefined, { month: 'short' })}</span>
      <span className="leaf-day">{d.getDate()}</span>
      <span className="leaf-week">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
    </time>
  );
}

/** "today", "tomorrow", "in 5 days", "in 3 weeks", "9 days ago": counted in calendar days. */
export function daysAway(iso: string, now: number = Date.now()): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(new Date(iso).getTime()) - midnight(now)) / DAY_MS);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${-days} days ago`;
  if (days < 14) return `in ${days} days`;
  return `in ${Math.floor(days / 7)} weeks`;
}

export function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

const FACE_COLOURS = ['#5e367c', '#356b24', '#b3321c', '#9a6a12', '#1f6f8b', '#a23b72'];

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '?';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

export type Tone = 'yes' | 'maybe' | 'no' | 'wait';

/** A person as a pill: a round face with their initials, in a colour that is always theirs. */
export function Person({
  name,
  tone = 'yes',
  colour,
}: {
  name: string;
  tone?: Tone;
  /** Their colour on a poll's board; without it, one worked out from the name. */
  colour?: string;
}) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  return (
    <span className={`person is-${tone}`}>
      <span
        className="face"
        aria-hidden="true"
        style={{ background: colour ?? FACE_COLOURS[hash % FACE_COLOURS.length] }}
      >
        {initials(name)}
      </span>
      <span className="person-name">{name}</span>
    </span>
  );
}

/** `on` filled dots out of `of`: how many have answered, how many are coming. */
export function Dots({ on, of }: { on: number; of: number }) {
  const shown = Math.min(of, 12);
  return (
    <span className="dots" aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => (
        <i key={i} className={i < on ? 'is-on' : ''} />
      ))}
    </span>
  );
}
