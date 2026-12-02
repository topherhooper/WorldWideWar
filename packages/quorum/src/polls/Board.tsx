import type { ReactNode } from 'react';

/**
 * The week board: the picture on Quorum's card on the front page, made real. Days run across,
 * times of day run down, and every slot is a rounded cell on a paper panel (the card's dark purple read as a hole in a bright page). The new-poll page
 * uses it to pick what to offer; the poll page uses it to show a dot for each friend who is
 * free, with the slot everyone can make lit up.
 */

/** One colour per person on a poll, in the order they joined. The card's five, then more. */
export const PEOPLE_COLOURS = [
  '#e8662c',
  '#e3b93a',
  '#6cc3cf',
  '#c2437a',
  '#9cc77e',
  '#b79be0',
  '#f2a0a0',
  '#7fa8f0',
];
export const colourOf = (index: number): string =>
  PEOPLE_COLOURS[index % PEOPLE_COLOURS.length] as string;

export interface Band {
  key: string;
  /** Short, for the board's left edge: "6 PM". */
  label: string;
  /** Under the label, smaller: the hours it stands for. */
  hours?: string;
  /** In full, for a screen reader: "6:00 – 10:00 PM". */
  name: string;
}

export interface BoardCell {
  className?: string;
  /** What a screen reader hears for the cell. */
  label: string;
  pressed?: boolean;
  onClick?: () => void;
  content?: ReactNode;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A local calendar day as YYYY-MM-DD: the key of a column. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const dayOf = (key: string) => new Date(`${key}T12:00`);

const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "6 PM", or "6:30 PM" when it does not start on the hour. */
export function shortTime(d: Date): string {
  return d.toLocaleTimeString(
    undefined,
    d.getMinutes() === 0 ? { hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' },
  );
}

/**
 * Lays any set of times out as a board: a column for each day one falls on, a row for each
 * distinct time of day. Polls made before the board, with odd hours, still land on it.
 */
export function layout<T extends { id: string; startsAt: string; endsAt: string }>(
  slots: T[],
): { days: string[]; bands: Band[]; at: (day: string, band: string) => T | undefined } {
  const days = new Set<string>();
  const bands = new Map<string, Band>();
  const cells = new Map<string, T>();
  const hours = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  for (const s of slots) {
    const start = new Date(s.startsAt);
    const end = new Date(s.endsAt);
    const day = dayKey(start);
    const band = `${clock(start)}-${clock(end)}`;
    days.add(day);
    if (!bands.has(band)) {
      bands.set(band, { key: band, label: shortTime(start), name: hours.formatRange(start, end) });
    }
    cells.set(`${day}|${band}`, s);
  }
  return {
    days: [...days].sort(),
    bands: [...bands.values()].sort((a, b) => a.key.localeCompare(b.key)),
    at: (day, band) => cells.get(`${day}|${band}`),
  };
}

export function Board({
  days,
  bands,
  cell,
  onDay,
  onBand,
  top,
}: {
  days: string[];
  bands: Band[];
  /** What sits at a day and a time, or null for a gap in the board. */
  cell: (day: string, band: Band) => BoardCell | null;
  /** Given, a day's heading becomes a button for the whole column. */
  onDay?: (day: string) => void;
  /** Given, a time's label becomes a button for the whole row. */
  onBand?: (band: Band) => void;
  /** The people, or the week's pager: whatever heads the board. */
  top?: ReactNode;
}) {
  const head = (day: string) => {
    const d = dayOf(day);
    const inner = (
      <>
        <span>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
        <b>{d.getDate()}</b>
      </>
    );
    const full = d.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
    return onDay !== undefined ? (
      <button
        key={day}
        type="button"
        className="board-day"
        aria-label={`All of ${full}`}
        onClick={() => onDay(day)}
      >
        {inner}
      </button>
    ) : (
      <span key={day} className="board-day" aria-label={full}>
        {inner}
      </span>
    );
  };

  return (
    <div className="board">
      {top !== undefined && <div className="board-top">{top}</div>}
      <div className="board-scroll">
        <div className="board-grid" style={{ ['--days' as string]: days.length }}>
          <span />
          {days.map(head)}
          {bands.map((band) => [
            onBand !== undefined ? (
              <button
                key={band.key}
                type="button"
                className="board-band"
                aria-label={`Every ${band.name}`}
                onClick={() => onBand(band)}
              >
                {band.label}
                {band.hours !== undefined && <small>{band.hours}</small>}
              </button>
            ) : (
              <span key={band.key} className="board-band">
                {band.label}
              </span>
            ),
            ...days.map((day) => {
              const c = cell(day, band);
              const key = `${day}|${band.key}`;
              if (c === null) return <span key={key} className="board-gap" />;
              const cls = `board-cell ${c.className ?? ''}`;
              return c.onClick !== undefined ? (
                <button
                  key={key}
                  type="button"
                  className={cls}
                  aria-label={c.label}
                  aria-pressed={c.pressed}
                  onClick={c.onClick}
                >
                  {c.content}
                </button>
              ) : (
                <span key={key} className={cls} role="img" aria-label={c.label}>
                  {c.content}
                </span>
              );
            }),
          ])}
        </div>
      </div>
    </div>
  );
}
