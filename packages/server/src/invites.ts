import { randomUUID } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import type {
  AnswerInviteRequest,
  CreateInviteRequest,
  InviteAnswer,
  InvitePreview,
  InviteSummaryView,
  InviteView,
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

export const MAX_GUESTS = 40;
const MAX_TITLE = 80;
const MAX_WHERE = 200;
const MAX_NOTE = 1000;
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

async function loadInvite(db: Firestore, inviteId: string): Promise<InviteDoc> {
  const snap = await invites(db).doc(inviteId).get();
  if (!snap.exists) throw new HttpError(404, 'invite not found');
  return snap.data() as InviteDoc;
}

function toView(id: string, doc: InviteDoc, me: string): InviteView {
  const guests = Object.entries(doc.guests)
    .sort(([aUid, a], [bUid, b]) => {
      if (aUid === doc.hostUid) return -1;
      if (bUid === doc.hostUid) return 1;
      return a.addedAt.toMillis() - b.addedAt.toMillis();
    })
    .map(([uid, g]) => ({ uid, name: g.name, answer: g.answer }));
  return {
    id,
    title: doc.title,
    hostUid: doc.hostUid,
    hostName: doc.hostName,
    status: doc.status,
    startsAt: doc.startsAt.toDate().toISOString(),
    endsAt: doc.endsAt?.toDate().toISOString() ?? null,
    where: doc.where,
    note: doc.note,
    fromPollId: doc.fromPollId,
    guests,
    me,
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
    guestUids: Object.keys(guests),
  };
  await invites(db).doc(id).set(doc);
  await usersCol(db).doc(user.uid).set({ name: user.name, email: user.email }, { merge: true });
  return { id };
}

/** Opening the link is what puts a friend on the guest list, unanswered. */
export async function openInvite(
  db: Firestore,
  inviteId: string,
  user: AuthedUser,
): Promise<InviteView> {
  const ref = invites(db).doc(inviteId);
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, 'invite not found');
    const invite = snap.data() as InviteDoc;
    if (invite.status === 'cancelled') throw new HttpError(409, 'this invite was cancelled');
    if (invite.guests[user.uid] !== undefined) return invite;
    if (Object.keys(invite.guests).length >= MAX_GUESTS) {
      throw new HttpError(409, 'this invite is full');
    }
    invite.guests[user.uid] = {
      name: user.name,
      email: user.email,
      answer: null,
      answeredAt: null,
      addedAt: Timestamp.now(),
    };
    invite.guestUids = Object.keys(invite.guests);
    tx.set(ref, invite);
    return invite;
  });
  await usersCol(db).doc(user.uid).set({ name: user.name, email: user.email }, { merge: true });
  return toView(inviteId, doc, user.uid);
}

/** No user. What a friend needs to decide to sign in: never the guest list or the address. */
export async function getInvitePreview(db: Firestore, inviteId: string): Promise<InvitePreview> {
  const invite = await loadInvite(db, inviteId);
  if (invite.status === 'cancelled') throw new HttpError(404, 'invite not found');
  return {
    title: invite.title,
    hostName: invite.hostName,
    startsAt: invite.startsAt.toDate().toISOString(),
    status: invite.status,
  };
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
  guest: InviteGuest & { email: string },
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
  const lines = [
    `${SAID[answer]}: ${invite.title}`,
    '',
    `When: ${when}`,
    ...(invite.where !== '' ? [`Where: ${invite.where}`] : []),
    `Host: ${invite.hostName}`,
    ...(invite.note !== '' ? ['', invite.note] : []),
    '',
    `Change your answer or see who's coming: ${quorumUrl}/i/${inviteId}`,
  ];
  return { to: guest.email, subject: `${SAID[answer]}: ${invite.title}`, text: lines.join('\n') };
}

/**
 * Yes, maybe or no, changeable until the invite is cancelled. Each answer mails the guest a
 * confirmation with the details; mail failing never fails the answer.
 */
export async function answerInvite(
  db: Firestore,
  mail: InviteMail,
  inviteId: string,
  user: AuthedUser,
  req: AnswerInviteRequest,
): Promise<InviteView> {
  const answer = req?.answer;
  if (!ANSWERS.includes(answer)) throw new HttpError(400, 'answer yes, maybe or no');
  const ref = invites(db).doc(inviteId);
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, 'invite not found');
    const invite = snap.data() as InviteDoc;
    if (invite.status !== 'open') throw new HttpError(409, 'this invite was cancelled');
    const me = invite.guests[user.uid];
    if (me === undefined) throw new HttpError(403, 'open the invite link first');
    me.answer = answer;
    me.answeredAt = Timestamp.now();
    tx.set(ref, invite);
    return invite;
  });
  const me = doc.guests[user.uid];
  if (me.email !== null) {
    try {
      await mail.mailer.send(
        confirmationMail(inviteId, doc, { ...me, email: me.email }, answer, mail.quorumUrl),
      );
    } catch (err) {
      console.error('[invite] confirmation mail failed:', err);
    }
  }
  return toView(inviteId, doc, user.uid);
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

export async function listInvites(db: Firestore, user: AuthedUser): Promise<InviteSummaryView[]> {
  // Single-field query, sorted in memory: no composite index (polls.ts does the same).
  const snap = await invites(db).where('guestUids', 'array-contains', user.uid).get();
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
