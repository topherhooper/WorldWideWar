import { createHash, randomUUID } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import type {
  CreateInviteRequest,
  InviteAnswer,
  InviteHostView,
  InvitePublicView,
  InviteSummaryView,
  RsvpInviteRequest,
  RsvpInviteResponse,
} from './api-types.js';
import { HttpError, type AuthedUser } from './games.js';
import type { Mailer } from './mailer.js';
import {
  invites,
  polls,
  usersCol,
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
const MAX_SPAN_MS = 24 * 60 * 60 * 1000;
const MAX_LISTED = 50;
const ANSWERS: readonly InviteAnswer[] = ['yes', 'maybe', 'no'];

/** What sending a confirmation needs; routes pass it in, tests pass a LogMailer. */
export interface InviteMail {
  mailer: Mailer;
  /** Where Quorum is served, for the link in the mail. No trailing slash. */
  quorumUrl: string;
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
  return {
    id,
    title: doc.title,
    hostName: doc.hostName,
    status: doc.status,
    startsAt: doc.startsAt.toDate().toISOString(),
    endsAt: doc.endsAt?.toDate().toISOString() ?? null,
    where: doc.where,
    note: doc.note,
    coming: names('yes'),
    maybe: names('maybe'),
    you:
      mine === null || mine.answer === null
        ? null
        : { name: mine.name, email: mine.email ?? '', answer: mine.answer },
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
  const where = text(req?.where, MAX_WHERE, 'where');
  const note = text(req?.note, MAX_NOTE, 'the note');
  let title = text(req?.title, MAX_TITLE, 'the title');
  let startsAt: Date;
  let endsAt: Date | null;
  const guests: Record<string, InviteGuest> = {};
  let fromPollId: string | null = null;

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
    endsAt: endsAt === null ? null : Timestamp.fromDate(endsAt),
    timeZone: zone(req?.timeZone),
    where,
    note,
    fromPollId,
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

/** The words of the confirmation mail. Exported so a test can read them. */
export function confirmationMail(
  inviteId: string,
  invite: InviteDoc,
  to: string,
  answer: InviteAnswer,
  quorumUrl: string,
): { to: string; subject: string; text: string } {
  const when = new Intl.DateTimeFormat('en-US', {
    timeZone: invite.timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(invite.startsAt.toDate());
  // "to 10:00 PM": the end is only ever a time on the same night (or a span of under a day).
  const until =
    invite.endsAt === null
      ? ''
      : ` to ${new Intl.DateTimeFormat('en-US', { timeZone: invite.timeZone, hour: 'numeric', minute: '2-digit' }).format(invite.endsAt.toDate())}`;
  const lines = [
    `${SAID[answer]}: ${invite.title}`,
    '',
    `When: ${when}${until}`,
    ...(invite.where !== '' ? [`Where: ${invite.where}`] : []),
    `Host: ${invite.hostName}`,
    ...(invite.note !== '' ? ['', invite.note] : []),
    '',
    `Change your answer or see who's coming: ${quorumUrl}/i/${inviteId}`,
    '',
    `You got this because someone answered this invite with your email address. If that wasn't you, ignore it.`,
  ];
  return { to, subject: `${SAID[answer]}: ${invite.title}`, text: lines.join('\n') };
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
    me.answeredAt = Timestamp.now();
    me.tokenHash = hashToken(token);
    tx.set(ref, invite);
    return { doc: invite, guest: me };
  });
  try {
    await mail.mailer.send(confirmationMail(inviteId, doc, email, answer, mail.quorumUrl));
  } catch (err) {
    console.error('[invite] confirmation mail failed:', err);
  }
  return { token, invite: toPublic(inviteId, doc, guest) };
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
      .map((g) => ({ name: g.name, email: g.email, answer: g.answer })),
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
