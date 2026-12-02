import { createHash, randomUUID } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import type {
  CreateInviteRequest,
  GameInviteView,
  InviteAnswer,
  InviteHostView,
  InvitePublicView,
  InviteSummaryView,
  RsvpInviteRequest,
  RsvpInviteResponse,
} from './api-types.js';
import { describeGame, gameRef, hostedGame } from './game-blurbs.js';
import { HttpError, type AuthedUser } from './games.js';
import type { Mailer } from './mailer.js';
import {
  games,
  invites,
  polls,
  usersCol,
  type GameDoc,
  type InviteDoc,
  type InviteGuest,
  type PollDoc,
} from './store.js';

/**
 * An invite is a public page. Anyone with the link can read it and answer by leaving a name
 * and an email: no account, because the people a host invites to a party are not all people
 * who would sign in to a scheduling tool. Only making one, and seeing the guests' contact
 * details, needs the host's sign-in.
 */

export const MAX_GUESTS = 40;
const MAX_TITLE = 80;
const MAX_WHERE = 200;
const MAX_NOTE = 1000;
const MAX_NAME = 60;
const MAX_EMAIL = 200;
const MAX_LINK = 300;
const MAX_TAKES = 80;
const MAX_DAYS = 60;
const MAX_PLUS = 8;
const MAX_SPAN_MS = 24 * 60 * 60 * 1000;
const MAX_LISTED = 50;
const ANSWERS: readonly InviteAnswer[] = ['yes', 'maybe', 'no'];

/** What sending a confirmation needs; routes pass it in, tests pass a LogMailer. */
export interface InviteMail {
  mailer: Mailer;
  /** Where Quorum is served, for the link in the mail. No trailing slash. */
  quorumUrl: string;
  /** Where Play is served, for the link to a game's lobby. Absent, the mail leaves it out. */
  playUrl?: string;
}

function text(value: unknown, max: number, what: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length > max) throw new HttpError(400, `${what} can be at most ${max} characters`);
  return s;
}

function instant(value: unknown, what: string): Date {
  const date = typeof value === 'string' ? new Date(value) : null;
  if (date === null || Number.isNaN(date.getTime())) throw new HttpError(400, `bad ${what}`);
  return date;
}

/** An https link, or nothing. Anything else is refused, not quietly dropped. */
function httpsLink(value: unknown): string {
  const s = text(value, MAX_LINK, 'the link');
  if (s === '') return '';
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new HttpError(400, 'that link does not look right');
  }
  if (url.protocol !== 'https:') throw new HttpError(400, 'the link has to start with https://');
  return url.toString();
}

/** A whole number in range, or the fallback for anything else. */
function count(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

/** An IANA zone the runtime knows, or UTC. Only ever used to word the time in mail. */
function zone(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return 'UTC';
  }
}

/** Only the hash of a guest's token is stored, so a leaked document changes nobody's answer. */
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

async function loadInvite(db: Firestore, inviteId: string): Promise<InviteDoc> {
  const snap = await invites(db).doc(inviteId).get();
  if (!snap.exists) throw new HttpError(404, 'invite not found');
  return snap.data() as InviteDoc;
}

const byArrival = (a: InviteGuest, b: InviteGuest): number =>
  a.addedAt.toMillis() - b.addedAt.toMillis();

function toPublic(id: string, doc: InviteDoc, mine: InviteGuest | null): InvitePublicView {
  const guests = Object.values(doc.guests).sort(byArrival);
  const names = (answer: InviteAnswer) =>
    guests.filter((g) => g.answer === answer).map((g) => g.name);
  const online = doc.online === true;
  return {
    id,
    title: doc.title,
    hostName: doc.hostName,
    status: doc.status,
    startsAt: doc.startsAt.toDate().toISOString(),
    endsAt: doc.endsAt?.toDate().toISOString() ?? null,
    where: online ? '' : doc.where,
    note: doc.note,
    coming: names('yes'),
    maybe: names('maybe'),
    comingPlus: guests.filter((g) => g.answer === 'yes').map((g) => g.plus ?? 0),
    online,
    link: online ? (doc.link ?? '') : '',
    days: doc.days ?? null,
    takes: doc.takes ?? '',
    game: doc.game != null ? describeGame(doc.game) : null,
    you:
      mine === null || mine.answer === null
        ? null
        : { name: mine.name, email: mine.email ?? '', answer: mine.answer, plus: mine.plus ?? 0 },
  };
}

/**
 * Two ways in. With `fromPollId` the invite grows out of a poll the caller organized and
 * locked: the locked time becomes the time, and everyone on the poll becomes a guest, already
 * "yes" if they said yes to that time. Without it the host names the time themselves.
 */
export async function createInvite(
  db: Firestore,
  user: AuthedUser,
  req: CreateInviteRequest,
): Promise<{ id: string }> {
  const now = Timestamp.now();
  const online = req?.online === true;
  const where = online ? '' : text(req?.where, MAX_WHERE, 'where');
  const note = text(req?.note, MAX_NOTE, 'the note');
  const link = online ? httpsLink(req?.link) : '';
  const takes = text(req?.takes, MAX_TAKES, 'how long it takes');
  if (req?.days !== undefined && count(req.days, 2, MAX_DAYS, 0) === 0) {
    throw new HttpError(400, `it can run for 2 to ${MAX_DAYS} days`);
  }
  const days = req?.days ?? null;
  let title = text(req?.title, MAX_TITLE, 'the title');
  let startsAt: Date;
  let endsAt: Date | null;
  const guests: Record<string, InviteGuest> = {};
  let fromPollId: string | null = null;
  // Checked before anything is written, so a guest of a game cannot hang an invite on it.
  let game =
    typeof req?.forGameId === 'string' && req.forGameId !== ''
      ? await hostedGame(db, req.forGameId, user)
      : null;

  if (typeof req?.fromPollId === 'string' && req.fromPollId !== '') {
    const snap = await polls(db).doc(req.fromPollId).get();
    if (!snap.exists) throw new HttpError(404, 'poll not found');
    const poll = snap.data() as PollDoc;
    if (poll.createdBy !== user.uid) {
      throw new HttpError(403, 'only the organizer can turn a poll into an invite');
    }
    const locked = poll.candidates.find((c) => c.id === poll.lockedCandidateId);
    if (poll.status !== 'locked' || locked === undefined) {
      throw new HttpError(409, 'lock a time on the poll first');
    }
    fromPollId = req.fromPollId;
    // A poll started from a lobby brings its game along; the organizer is that game's host.
    if (game === null && poll.game != null) game = poll.game;
    if (title === '') title = poll.title;
    startsAt = locked.startsAt.toDate();
    endsAt = locked.endsAt.toDate();
    for (const [uid, m] of Object.entries(poll.members)) {
      const saidYes = m.answers[locked.id] === 'yes';
      guests[uid] = {
        name: m.name,
        email: m.email,
        answer: saidYes ? 'yes' : null,
        answeredAt: saidYes ? now : null,
        addedAt: m.joinedAt,
        tokenHash: null,
      };
    }
  } else {
    startsAt = instant(req?.startsAt, 'start time');
    if (startsAt.getTime() <= Date.now()) throw new HttpError(400, 'that time is in the past');
    endsAt =
      req?.endsAt === undefined || req.endsAt === null ? null : instant(req.endsAt, 'end time');
    if (endsAt !== null) {
      if (endsAt.getTime() <= startsAt.getTime()) {
        throw new HttpError(400, 'it must end after it starts');
      }
      if (endsAt.getTime() - startsAt.getTime() > MAX_SPAN_MS) {
        throw new HttpError(400, 'it can be at most 24 hours long');
      }
    }
  }
  if (title === '') throw new HttpError(400, `the title must be 1-${MAX_TITLE} characters`);

  // The host is coming to their own party.
  guests[user.uid] = {
    name: user.name,
    email: user.email,
    answer: 'yes',
    answeredAt: now,
    addedAt: guests[user.uid]?.addedAt ?? now,
    tokenHash: null,
  };

  const id = randomUUID();
  const doc: InviteDoc = {
    title,
    hostUid: user.uid,
    hostName: user.name,
    createdAt: now,
    status: 'open',
    startsAt: Timestamp.fromDate(startsAt),
    // Something that runs for days has no closing time on the first one.
    endsAt: endsAt === null || days !== null ? null : Timestamp.fromDate(endsAt),
    timeZone: zone(req?.timeZone),
    where,
    note,
    ...(online ? { online, link } : {}),
    ...(days !== null ? { days } : {}),
    ...(takes !== '' ? { takes } : {}),
    fromPollId,
    ...(game !== null ? { game } : {}),
    guests,
    memberUids: Object.keys(guests),
  };
  await invites(db).doc(id).set(doc);
  await usersCol(db).doc(user.uid).set({ name: user.name, email: user.email }, { merge: true });
  return { id };
}

/**
 * The invitation, for anyone with the link. Names of who is coming, never their contact
 * details. A cancelled invite still reads, and says so. `token` is the one a browser was
 * given when it answered; with it the page can show that guest their own answer.
 */
export async function getInvitePublic(
  db: Firestore,
  inviteId: string,
  token?: string,
): Promise<InvitePublicView> {
  const invite = await loadInvite(db, inviteId);
  const hash = token !== undefined && token !== '' ? hashToken(token) : null;
  const mine =
    hash === null ? null : Object.values(invite.guests).find((g) => g.tokenHash === hash);
  return toPublic(inviteId, invite, mine ?? null);
}

const SAID: Record<InviteAnswer, string> = {
  yes: "You're in",
  maybe: 'You said maybe',
  no: "You're out",
};

const html = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A Google Calendar link that opens with the event filled in. Two hours if no end was given. */
function calendarLink(invite: InviteDoc, link: string): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const start = invite.startsAt.toDate();
  const end = invite.endsAt?.toDate() ?? new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: invite.title,
    dates: `${stamp(start)}/${stamp(end)}`,
    details: [invite.note, link].filter((s) => s !== '').join('\n\n'),
    ...(invite.where !== '' ? { location: invite.where } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * The same event as a calendar file (RFC 5545). Attached to the mail, it is what makes Gmail,
 * Apple Mail and Outlook show the event above the message with a button to add it, without
 * the guest having to find the link.
 *
 * METHOD is PUBLISH, not REQUEST. REQUEST would make the mail client draw its own Yes / Maybe /
 * No buttons, whose answers go by email to the organizer and never reach this site; the
 * invite's own buttons are the ones that count. The UID is the invite's id, so a second mail
 * about the same invite (a changed answer) updates the one calendar entry instead of adding
 * another.
 */
export function calendarFile(inviteId: string, invite: InviteDoc, link: string): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // Lines longer than 75 octets are folded: a line break, then a space.
  const fold = (line: string): string => {
    const bytes = Buffer.from(line, 'utf8');
    if (bytes.length <= 75) return line;
    const parts: string[] = [];
    let rest = line;
    while (Buffer.byteLength(rest, 'utf8') > 75) {
      let cut = 74;
      while (Buffer.byteLength(rest.slice(0, cut), 'utf8') > 74) cut--;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    parts.push(rest);
    return parts.join('\r\n ');
  };
  const start = invite.startsAt.toDate();
  const end = invite.endsAt?.toDate() ?? new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const details = [invite.note, `Who's coming, or change your answer: ${link}`].filter(
    (s) => s !== '',
  );
  return (
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//topherhooper.com//Quorum//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${inviteId}@quorum.topherhooper.com`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${esc(invite.title)}`,
      ...(invite.where !== '' ? [`LOCATION:${esc(invite.where)}`] : []),
      `DESCRIPTION:${esc(details.join('\n\n'))}`,
      `URL:${link}`,
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
    ]
      .map(fold)
      .join('\r\n') + '\r\n'
  );
}

const SAID_LONG: Record<InviteAnswer, string> = {
  yes: "You're in.",
  maybe: "You're a maybe.",
  no: "You can't make it.",
};
/** The colours of the answer badge: [text, background], the site's leaf, sun and ember. */
const BADGE: Record<InviteAnswer, [string, string]> = {
  yes: ['#356b24', '#e2efd9'],
  maybe: ['#7a5a00', '#fbefc7'],
  no: ['#b3321c', '#fbe9e4'],
};

/**
 * The confirmation a guest gets for an answer: the invitation again, what they said, a way
 * back to change it, and a one-tap way into their calendar. Sent as HTML with a plain-text
 * twin, because half of mail is read in clients that show only one of them. The HTML is
 * tables and inline styles on purpose; that is what mail clients render reliably. Exported so
 * a test can read it.
 */
export function confirmationMail(
  inviteId: string,
  invite: InviteDoc,
  to: string,
  answer: InviteAnswer,
  quorumUrl: string,
  playUrl?: string,
): {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; content: string; contentType: string }[];
} {
  const zone = { timeZone: invite.timeZone };
  const fmt = (o: Intl.DateTimeFormatOptions, d: Date) =>
    new Intl.DateTimeFormat('en-US', { ...zone, ...o }).format(d);
  const start = invite.startsAt.toDate();
  const day = fmt({ weekday: 'long', month: 'long', day: 'numeric' }, start);
  const time = fmt({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }, start);
  // "to 10:00 PM": the end is only ever a time on the same night (or a span of under a day).
  const until =
    invite.endsAt === null
      ? ''
      : ` to ${fmt({ hour: 'numeric', minute: '2-digit' }, invite.endsAt.toDate())}`;
  const days = invite.days ?? null;
  const when =
    days !== null
      ? `starts ${day} at ${time}, then for about ${days} days`
      : `${day} at ${time}${until}`;
  const place = invite.online === true ? 'Online, from wherever you are' : invite.where;
  const join = invite.online === true ? (invite.link ?? '') : '';
  const takes = invite.takes ?? '';
  const link = `${quorumUrl}/i/${inviteId}`;
  const calendar = answer === 'no' ? null : calendarLink(invite, link);
  // For a game night, the way to the table: only for someone who might come.
  const described = invite.game != null ? describeGame(invite.game) : null;
  const played = described?.name ?? '';
  // How to play goes to someone who might come, with the way to their seat.
  const steps = described !== null && answer !== 'no' ? described.steps : [];
  const seat =
    invite.game != null && answer !== 'no' && playUrl !== undefined
      ? `${playUrl}/g/${invite.game.id}`
      : null;
  // The date is in the subject so the mail is findable later by searching for the day.
  const subject = `${SAID[answer]}: ${invite.title} (${fmt({ weekday: 'short', month: 'short', day: 'numeric' }, start)})`;
  const why = `You got this because someone answered this invite with your email address. If that wasn't you, ignore it.`;

  const text = [
    `${SAID_LONG[answer]} ${invite.title}`,
    '',
    `When: ${when}`,
    ...(place !== '' ? [`Where: ${place}`] : []),
    ...(join !== '' ? [`Link: ${join}`] : []),
    ...(takes !== '' ? [`Takes: ${takes}`] : []),
    `Host: ${invite.hostName}`,
    ...(invite.note !== '' ? ['', invite.note] : []),
    ...(seat !== null
      ? ['', `We are playing ${played}. Take your seat before the night: ${seat}`]
      : []),
    ...(steps.length > 0
      ? ['', `How to play ${played}:`, ...steps.map((t, i) => `${i + 1}. ${t}`)]
      : []),
    '',
    `Change your answer or see who's coming: ${link}`,
    ...(calendar !== null ? [`Add it to Google Calendar: ${calendar}`] : []),
    '',
    why,
  ].join('\n');

  const [badgeInk, badgeFill] = BADGE[answer];
  const label =
    'font-size:11px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:#655a76;';
  const fact = 'font-size:19px;font-weight:bold;color:#2a1c3d;padding-bottom:14px;';
  const button =
    'display:inline-block;padding:12px 22px;border-radius:999px;font-weight:bold;font-size:15px;text-decoration:none;';
  const body = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:#cfe9e6;">
<div style="display:none;max-height:0;overflow:hidden;">${html(`${SAID_LONG[answer]} ${when}${place !== '' ? `, ${place}` : ''}.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#cfe9e6;">
<tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fdfcf9;border-radius:14px;font-family:Arial,Helvetica,sans-serif;color:#2a1c3d;">
    <tr><td align="center" style="padding:30px 28px 6px;">
      <div style="font-size:14px;font-weight:bold;color:#5e367c;">${html(invite.hostName)} is having people over</div>
      <div style="font-size:36px;line-height:1.05;font-weight:bold;letter-spacing:-1px;padding:8px 0 14px;">${html(invite.title)}</div>
      <span style="display:inline-block;padding:7px 16px;border-radius:999px;background:${badgeFill};color:${badgeInk};font-weight:bold;font-size:15px;">${html(SAID_LONG[answer])}</span>
    </td></tr>
    <tr><td align="center" style="padding:22px 28px 4px;">
      <div style="${label}">When</div>
      <div style="${fact}">${html(when)}</div>
      ${place !== '' ? `<div style="${label}">Where</div><div style="${fact}">${html(place)}${join !== '' ? `<br><a href="${html(join)}" style="color:#5e367c;font-size:15px;">Open the link</a>` : ''}</div>` : ''}
      ${takes !== '' ? `<div style="${label}">Takes</div><div style="${fact}">${html(takes)}</div>` : ''}
      ${invite.note !== '' ? `<div style="font-size:15px;line-height:1.5;padding-bottom:14px;white-space:pre-wrap;">${html(invite.note)}</div>` : ''}
    </td></tr>
    ${steps.length > 0 ? `<tr><td style="padding:4px 28px 12px;"><div style="${label}text-align:center;padding-bottom:8px;">How to play ${html(played)}</div><ol style="margin:0;padding-left:22px;font-size:15px;line-height:1.5;text-align:left;">${steps.map((t) => `<li style="padding-bottom:6px;">${html(t)}</li>`).join('')}</ol></td></tr>` : ''}
    <tr><td align="center" style="padding:6px 28px 30px;">
      <a href="${html(link)}" style="${button}background:#5e367c;color:#ffffff;">See who's coming or change your answer</a>
      ${seat !== null ? `<div style="padding-top:14px;font-size:15px;">We are playing <b>${html(played)}</b>. <a href="${html(seat)}" style="color:#5e367c;font-weight:bold;">Take your seat</a> before the night.</div>` : ''}
      ${calendar !== null ? `<div style="padding-top:14px;"><a href="${html(calendar)}" style="color:#5e367c;font-weight:bold;font-size:14px;">Add to Google Calendar</a></div>` : ''}
    </td></tr>
  </table>
  <div style="max-width:520px;padding:16px 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#3d5a5e;">${html(why)}<br>Sent by Quorum, on topherhooper.com.</div>
</td></tr>
</table>
</body>
</html>`;
  return {
    to,
    subject,
    text,
    html: body,
    // Nothing to put in a calendar for someone who is not coming.
    ...(answer === 'no'
      ? {}
      : {
          attachments: [
            {
              filename: 'invite.ics',
              content: calendarFile(inviteId, invite, link),
              contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
            },
          ],
        }),
  };
}

/**
 * Yes, maybe or no, from anyone with the link, with a name and an email. No account.
 *
 * Who is answering is settled in this order: the browser's token from an earlier answer; then
 * the email, so answering again from another device, or as someone carried over from the
 * poll, updates that one guest instead of adding a second; then a new guest. Matching on
 * email means anyone who knows a guest's address can change that guest's answer. For a party
 * among friends that is the right trade against making people sign in, and the guest is told
 * by mail every time.
 */
export async function rsvpInvite(
  db: Firestore,
  mail: InviteMail,
  inviteId: string,
  req: RsvpInviteRequest,
): Promise<RsvpInviteResponse> {
  const answer = req?.answer;
  if (!ANSWERS.includes(answer)) throw new HttpError(400, 'answer yes, maybe or no');
  const name = text(req?.name, MAX_NAME, 'your name');
  if (name === '') throw new HttpError(400, 'tell the host who you are');
  const email = text(req?.email, MAX_EMAIL, 'your email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'that email looks wrong');
  const given = typeof req?.token === 'string' && req.token !== '' ? hashToken(req.token) : null;

  const token = randomUUID();
  const ref = invites(db).doc(inviteId);
  const { doc, guest } = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, 'invite not found');
    const invite = snap.data() as InviteDoc;
    if (invite.status !== 'open') throw new HttpError(409, 'this invite was cancelled');
    const all = Object.values(invite.guests);
    let me =
      (given !== null ? all.find((g) => g.tokenHash === given) : undefined) ??
      all.find((g) => g.email !== null && g.email.toLowerCase() === email);
    if (me === undefined) {
      if (all.length >= MAX_GUESTS) throw new HttpError(409, 'this invite is full');
      me = {
        name,
        email,
        answer: null,
        answeredAt: null,
        addedAt: Timestamp.now(),
        tokenHash: null,
      };
      invite.guests[`g-${randomUUID()}`] = me;
    }
    me.name = name;
    me.email = email;
    me.answer = answer;
    // Nobody brings company to something they are not coming to.
    me.plus = answer === 'no' ? 0 : count(req?.plus, 0, MAX_PLUS, me.plus ?? 0);
    me.answeredAt = Timestamp.now();
    me.tokenHash = hashToken(token);
    tx.set(ref, invite);
    return { doc: invite, guest: me };
  });
  try {
    await mail.mailer.send(
      confirmationMail(inviteId, doc, email, answer, mail.quorumUrl, mail.playUrl),
    );
  } catch (err) {
    console.error('[invite] confirmation mail failed:', err);
  }
  return { token, invite: toPublic(inviteId, doc, guest) };
}

const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
  a != null && b != null && a.trim() !== '' && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What a game's lobby shows about getting people there: the newest open invite, a poll still
 * finding a time, the game described for a guest, and which of the invite's guests already
 * have a seat. Anyone signed in may ask, because the lobby link is already what lets them see
 * the game, and nothing here is more than the public invite page says: names, never contact
 * details. The matching is done here for that reason.
 */
export async function inviteForGame(db: Firestore, gameId: string): Promise<GameInviteView> {
  const gameSnap = await games(db).doc(gameId).get();
  if (!gameSnap.exists) throw new HttpError(404, 'game not found');
  const game = gameSnap.data() as GameDoc;

  // One equality on a map field each, sorted in memory: no composite index.
  const [inviteSnap, pollSnap] = await Promise.all([
    invites(db).where('game.id', '==', gameId).get(),
    polls(db).where('game.id', '==', gameId).get(),
  ]);
  const invite = inviteSnap.docs
    .map((d) => ({ id: d.id, doc: d.data() as InviteDoc }))
    .filter((x) => x.doc.status === 'open')
    .sort((a, b) => b.doc.createdAt.toMillis() - a.doc.createdAt.toMillis())[0];
  const poll = pollSnap.docs
    .map((d) => ({ id: d.id, doc: d.data() as PollDoc }))
    .filter((x) => x.doc.status === 'open')
    .sort((a, b) => b.doc.createdAt.toMillis() - a.doc.createdAt.toMillis())[0];

  const seats = (game.seats ?? []).filter((seat) => seat !== null);
  const seatedNames =
    invite === undefined
      ? []
      : Object.entries(invite.doc.guests)
          .filter(([key, guest]) =>
            seats.some(
              (seat) =>
                // The same account, the same email, or failing both the same name: a guest
                // the host seated on their own phone has neither of the first two.
                seat.uid === key ||
                same(seat.email, guest.email) ||
                same(seat.name, guest.name) ||
                (seat.dependents ?? []).some((d) => same(d.name, guest.name)),
            ),
          )
          .map(([, guest]) => guest.name);

  return {
    inviteId: invite?.id ?? null,
    pollId: poll?.id ?? null,
    game: describeGame(gameRef(gameId, game)),
    seatedNames,
  };
}

/** The host's view: everyone, with the contact details they left. */
export async function getInviteForHost(
  db: Firestore,
  inviteId: string,
  user: AuthedUser,
): Promise<InviteHostView> {
  const invite = await loadInvite(db, inviteId);
  if (invite.hostUid !== user.uid) throw new HttpError(403, 'only the host can see the guest list');
  return {
    id: inviteId,
    fromPollId: invite.fromPollId,
    guests: Object.values(invite.guests)
      .sort(byArrival)
      .map((g) => ({ name: g.name, email: g.email, answer: g.answer, plus: g.plus ?? 0 })),
  };
}

/** Not a delete: a link in a group chat should say "cancelled", not 404. */
export async function cancelInvite(
  db: Firestore,
  inviteId: string,
  user: AuthedUser,
): Promise<{ ok: true }> {
  const ref = invites(db).doc(inviteId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, 'invite not found');
    const invite = snap.data() as InviteDoc;
    if (invite.hostUid !== user.uid) throw new HttpError(403, 'only the host can cancel');
    invite.status = 'cancelled';
    tx.set(ref, invite);
  });
  return { ok: true };
}

/** What a signed-in person hosts, plus what reached them through a poll they were on. */
export async function listInvites(db: Firestore, user: AuthedUser): Promise<InviteSummaryView[]> {
  // Single-field query, sorted in memory: no composite index (polls.ts does the same).
  const snap = await invites(db).where('memberUids', 'array-contains', user.uid).get();
  const rows = snap.docs.map((d) => {
    const invite = d.data() as InviteDoc;
    const summary: InviteSummaryView = {
      id: d.id,
      title: invite.title,
      status: invite.status,
      startsAt: invite.startsAt.toDate().toISOString(),
      isHost: invite.hostUid === user.uid,
      myAnswer: invite.guests[user.uid]?.answer ?? null,
      yesCount: Object.values(invite.guests).filter((g) => g.answer === 'yes').length,
    };
    return summary;
  });
  // Soonest first; what has already happened sinks below what has not.
  const now = Date.now();
  rows.sort((a, b) => {
    const past = Number(Date.parse(a.startsAt) < now) - Number(Date.parse(b.startsAt) < now);
    return past !== 0 ? past : a.startsAt.localeCompare(b.startsAt);
  });
  return rows.slice(0, MAX_LISTED);
}
