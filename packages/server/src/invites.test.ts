import { beforeEach, describe, expect, it } from 'vitest';

import { HttpError, type AuthedUser } from './games.js';
import {
  answerInvite,
  cancelInvite,
  createInvite,
  getInvitePreview,
  listInvites,
  openInvite,
} from './invites.js';
import { LogMailer } from './mailer.js';
import { answerPoll, createPoll, joinPoll, lockPoll } from './polls.js';
import { clearFirestore, emulatorDb } from './testing.js';

const alice: AuthedUser = { uid: 'u-alice', name: 'Alice', email: 'alice@test.dev' };
const bob: AuthedUser = { uid: 'u-bob', name: 'Bob', email: 'bob@test.dev' };
const carol: AuthedUser = { uid: 'u-carol', name: 'Carol', email: 'carol@test.dev' };

const HOUR = 60 * 60 * 1000;
const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

const statusOf = async (p: Promise<unknown>): Promise<number | null> => {
  try {
    await p;
    return null;
  } catch (err) {
    return err instanceof HttpError ? err.statusCode : -1;
  }
};

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('invites', () => {
  const db = emulatorDb();
  let mailer: LogMailer;
  const mail = () => ({ mailer, quorumUrl: 'https://quorum.test' });
  beforeEach(async () => {
    await clearFirestore();
    mailer = new LogMailer();
  });

  const make = async (): Promise<string> =>
    (
      await createInvite(db, alice, {
        title: 'Game night',
        startsAt: iso(48 * HOUR),
        where: 'Our place',
        note: 'Bring a snack.',
        timeZone: 'America/Chicago',
      })
    ).id;

  it('a host makes one and is down as coming; a friend opens the link and answers', async () => {
    const id = await make();
    const opened = await openInvite(db, id, bob);
    expect(opened.guests.map((g) => [g.name, g.answer])).toEqual([
      ['Alice', 'yes'],
      ['Bob', null],
    ]);
    const answered = await answerInvite(db, mail(), id, bob, { answer: 'maybe' });
    expect(answered.guests.find((g) => g.uid === bob.uid)?.answer).toBe('maybe');
    // and can change their mind
    const again = await answerInvite(db, mail(), id, bob, { answer: 'yes' });
    expect(again.guests.filter((g) => g.answer === 'yes').length).toBe(2);
  });

  it('mails the guest a confirmation with the details and a link back', async () => {
    const id = await make();
    await openInvite(db, id, bob);
    await answerInvite(db, mail(), id, bob, { answer: 'yes' });
    expect(mailer.sent).toHaveLength(1);
    const sent = mailer.sent[0];
    expect(sent.to).toBe('bob@test.dev');
    expect(sent.subject).toBe("You're in: Game night");
    expect(sent.text).toContain('Where: Our place');
    expect(sent.text).toContain('Host: Alice');
    expect(sent.text).toContain('Bring a snack.');
    expect(sent.text).toContain(`https://quorum.test/i/${id}`);
    expect(sent.text).toMatch(/When: \w+day, \w+ \d+ at \d+:\d\d [AP]M C[SD]T/);
  });

  it('refuses a bad invite and a bad answer', async () => {
    expect(await statusOf(createInvite(db, alice, { title: '', startsAt: iso(HOUR) }))).toBe(400);
    expect(await statusOf(createInvite(db, alice, { title: 'x', startsAt: iso(-HOUR) }))).toBe(400);
    expect(await statusOf(createInvite(db, alice, { title: 'x' }))).toBe(400);
    const id = await make();
    // answering without opening the link first
    expect(await statusOf(answerInvite(db, mail(), id, bob, { answer: 'yes' }))).toBe(403);
    await openInvite(db, id, bob);
    expect(await statusOf(answerInvite(db, mail(), id, bob, { answer: 'perhaps' as 'yes' }))).toBe(
      400,
    );
    expect(mailer.sent).toHaveLength(0);
  });

  it('shows a signed-out friend the title, host and time, and nothing once cancelled', async () => {
    const id = await make();
    const preview = await getInvitePreview(db, id);
    expect(preview).toMatchObject({ title: 'Game night', hostName: 'Alice', status: 'open' });
    expect(Object.keys(preview).sort()).toEqual(['hostName', 'startsAt', 'status', 'title']);
    expect(await statusOf(cancelInvite(db, id, bob))).toBe(403);
    await cancelInvite(db, id, alice);
    expect(await statusOf(getInvitePreview(db, id))).toBe(404);
    expect(await statusOf(openInvite(db, id, carol))).toBe(409);
  });

  it('lists what you host and what you were invited to, soonest first', async () => {
    const later = (await createInvite(db, alice, { title: 'Later', startsAt: iso(96 * HOUR) })).id;
    const sooner = await make();
    await openInvite(db, sooner, bob);
    expect((await listInvites(db, alice)).map((i) => i.id)).toEqual([sooner, later]);
    const bobs = await listInvites(db, bob);
    expect(bobs).toHaveLength(1);
    expect(bobs[0]).toMatchObject({ isHost: false, myAnswer: null, yesCount: 1 });
  });

  describe('from a locked poll', () => {
    const lockedPoll = async () => {
      const { id } = await createPoll(db, alice, {
        title: 'Board games',
        candidates: [
          { startsAt: iso(48 * HOUR), endsAt: iso(52 * HOUR) },
          { startsAt: iso(72 * HOUR), endsAt: iso(76 * HOUR) },
        ],
      });
      const bobView = await joinPoll(db, id, bob);
      const carolView = await joinPoll(db, id, carol);
      const [first, second] = bobView.candidates;
      await answerPoll(db, id, bob, { answers: { [first.id]: 'yes', [second.id]: 'no' } });
      await answerPoll(db, id, carol, { answers: { [first.id]: 'no', [second.id]: 'yes' } });
      expect(carolView.members).toHaveLength(3);
      return { id, first };
    };

    it('carries the time and the people over, already coming if they said yes to it', async () => {
      const { id: pollId, first } = await lockedPoll();
      expect(await statusOf(createInvite(db, alice, { fromPollId: pollId }))).toBe(409); // not locked
      await lockPoll(db, pollId, alice, { candidateId: first.id });
      expect(await statusOf(createInvite(db, bob, { fromPollId: pollId }))).toBe(403);
      const { id } = await createInvite(db, alice, { fromPollId: pollId, where: 'Our place' });
      const view = await openInvite(db, id, alice);
      expect(view.title).toBe('Board games');
      expect(view.startsAt).toBe(first.startsAt);
      expect(view.fromPollId).toBe(pollId);
      expect(Object.fromEntries(view.guests.map((g) => [g.name, g.answer]))).toEqual({
        Alice: 'yes',
        Bob: 'yes',
        Carol: null,
      });
      // Carol finds it in her list without ever opening the link.
      expect((await listInvites(db, carol)).map((i) => i.id)).toEqual([id]);
    });
  });
});
