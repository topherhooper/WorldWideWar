const DAY: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

/**
 * "Saturday, December 12 at 7:00 PM", in the reader's own zone. With an end it becomes
 * "… at 7:00 PM to 10:00 PM", and names the day again only when the end falls on another one
 * and is not just the small hours of the same night.
 */
export function formatWhen(startIso: string, endIso?: string | null): string {
  const start = new Date(startIso);
  const from = `${start.toLocaleDateString(undefined, DAY)} at ${start.toLocaleTimeString(undefined, TIME)}`;
  if (endIso === undefined || endIso === null) return from;
  const end = new Date(endIso);
  const until = end.toLocaleTimeString(undefined, TIME);
  const sameNight =
    end.toDateString() === start.toDateString() || end.getTime() - start.getTime() < 12 * 3_600_000;
  return sameNight
    ? `${from} to ${until}`
    : `${from} to ${end.toLocaleDateString(undefined, DAY)} at ${until}`;
}
