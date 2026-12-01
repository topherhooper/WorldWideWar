import { beforeEach, describe, expect, it } from 'vitest';

import { HttpError, type AuthedUser } from './games.js';
import {
  cancelInvite,
  createInvite,
  getInviteForHost,
  getInvitePublic,
  listInvites,
  rsvpInvite,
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
  const dana = { name: 'Dana', email: 'Dana@Friends.test' };

  it('anyone with the link reads it, with no account, and sees names but no contact details', async () => {
    const id = await make();
    const page = await getInvitePublic(db, id);
    expect(page).toMatchObject({
      title: 'Game night',
      hostName: 'Alice',
      where: 'Our place',
      note: 'Bring a snack.',
      coming: ['Alice'],
      maybe: [],
      you: null,
    });
    expect(JSON.stringify(page)).not.toContain('alice@test.dev');
  });

  it('a guest answers with a name and an email, and can change their mind from the same browser', async () => {
    const id = await make();
    const first = await rsvpInvite(db, mail(), id, { ...dana, answer: 'maybe' });
    expect(first.invite.maybe).toEqual(['Dana']);
    expect(first.invite.you).toEqual({ name: 'Dana', email: 'dana@friends.test', answer: 'maybe' });
    // the token shows the page their own answer again
    expect((await getInvitePublic(db, id, first.token)).you?.answer).toBe('maybe');
    expect((await getInvitePublic(db, id, 'not-a-token')).you).toBeNull();
    const second = await rsvpInvite(db, mail(), id, {
      ...dana,
      answer: 'yes',
      token: first.token,
    });
    expect(second.invite.coming).toEqual(['Alice', 'Dana']);
    expect(second.invite.maybe).toEqual([]);
  });

  it('the same email from another device updates that guest, not a second one', async () => {
    const id = await make();
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
    const again = await rsvpInvite(db, mail(), id, {
      name: 'Dana R',
      email: 'dana@friends.test',
      answer: 'no',
    });
    expect(again.invite.coming).toEqual(['Alice']);
    const host = await getInviteForHost(db, id, alice);
    expect(host.guests.map((g) => [g.name, g.answer])).toEqual([
      ['Alice', 'yes'],
      ['Dana R', 'no'],
    ]);
  });

  it('mails the guest a confirmation with the details and a link back', async () => {
    const id = await make();
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
    expect(mailer.sent).toHaveLength(1);
    const sent = mailer.sent[0];
    expect(sent.to).toBe('dana@friends.test');
    // the date is in the subject, so the mail can be found by the day
    expect(sent.subject).toMatch(/^You're in: Game night \(\w{3}, \w{3} \d+\)$/);
    expect(sent.text).toContain("You're in. Game night");
    expect(sent.text).toContain('Where: Our place');
    expect(sent.text).toContain('Host: Alice');
    expect(sent.text).toContain('Bring a snack.');
    expect(sent.text).toContain(`https://quorum.test/i/${id}`);
    expect(sent.text).toMatch(/When: \w+day, \w+ \d+ at \d+:\d\d [AP]M C[SD]T/);
    // one tap into a calendar, with the place and a two-hour default when no end was given
    expect(sent.text).toContain('https://calendar.google.com/calendar/render?action=TEMPLATE');
    expect(sent.text).toContain('location=Our+place');
    // and the same thing laid out, for clients that show HTML
    expect(sent.html).toContain('Alice is having people over');
    expect(sent.html).toContain('Game night');
    expect(sent.html).toContain('Our place');
    expect(sent.html).toContain(`https://quorum.test/i/${id}`);
    expect(sent.html).toContain('Add to Google Calendar');
  });

  it('keeps an optional end time, shows it, and says it in the mail', async () => {
    const start = Date.now() + 48 * HOUR;
    const { id } = await createInvite(db, alice, {
      title: 'Game night',
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 3 * HOUR).toISOString(),
      timeZone: 'America/Chicago',
    });
    expect((await getInvitePublic(db, id)).endsAt).toBe(new Date(start + 3 * HOUR).toISOString());
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
    expect(mailer.sent[0].text).toMatch(/When: .+ at \d+:\d\d [AP]M C[SD]T to \d+:\d\d [AP]M/);
    // an end at or before the start, or more than a day out, is refused
    const bad = (endsAt: string) =>
      statusOf(
        createInvite(db, alice, { title: 'x', startsAt: new Date(start).toISOString(), endsAt }),
      );
    expect(await bad(new Date(start).toISOString())).toBe(400);
    expect(await bad(new Date(start + 25 * HOUR).toISOString())).toBe(400);
    // and without one the invite has none
    expect((await getInvitePublic(db, await make())).endsAt).toBeNull();
  });

  it('escapes what the host typed, and offers no calendar link to someone who said no', async () => {
    const { id } = await createInvite(db, alice, {
      title: 'Fish & <chips>',
      startsAt: iso(48 * HOUR),
      where: 'The "Anchor"',
    });
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'no' });
    const sent = mailer.sent[0];
    expect(sent.subject).toContain("You're out: Fish & <chips>");
    expect(sent.html).not.toContain('<chips>');
    expect(sent.html).toContain('Fish &#38; &#60;chips&#62;');
    expect(sent.html).toContain('You can&#39;t make it.');
    expect(sent.html).not.toContain('calendar.google.com');
    expect(sent.text).not.toContain('calendar.google.com');
  });

  it('refuses a bad invite and a bad answer, and mails nobody for them', async () => {
    expect(await statusOf(createInvite(db, alice, { title: '', startsAt: iso(HOUR) }))).toBe(400);
    expect(await statusOf(createInvite(db, alice, { title: 'x', startsAt: iso(-HOUR) }))).toBe(400);
    expect(await statusOf(createInvite(db, alice, { title: 'x' }))).toBe(400);
    const id = await make();
    const bad = (over: object) =>
      statusOf(rsvpInvite(db, mail(), id, { ...dana, answer: 'yes', ...over } as never));
    expect(await bad({ answer: 'perhaps' })).toBe(400);
    expect(await bad({ name: '  ' })).toBe(400);
    expect(await bad({ email: 'not-an-email' })).toBe(400);
    expect(
      await statusOf(rsvpInvite(db, mail(), 'no-such-invite', { ...dana, answer: 'yes' })),
    ).toBe(404);
    expect(mailer.sent).toHaveLength(0);
  });

  it('only the host sees contact details or cancels; a cancelled invite still reads but takes no answers', async () => {
    const id = await make();
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
    expect(await statusOf(getInviteForHost(db, id, bob))).toBe(403);
    expect((await getInviteForHost(db, id, alice)).guests[1]).toEqual({
      name: 'Dana',
      email: 'dana@friends.test',
      answer: 'yes',
    });
    expect(await statusOf(cancelInvite(db, id, bob))).toBe(403);
    await cancelInvite(db, id, alice);
    expect((await getInvitePublic(db, id)).status).toBe('cancelled');
    expect(await statusOf(rsvpInvite(db, mail(), id, { ...dana, answer: 'no' }))).toBe(409);
  });

  it('lists what you host, soonest first, and not what you merely answered', async () => {
    const later = (await createInvite(db, alice, { title: 'Later', startsAt: iso(96 * HOUR) })).id;
    const sooner = await make();
    await rsvpInvite(db, mail(), sooner, {
      name: 'Bob',
      email: bob.email as string,
      answer: 'yes',
    });
    expect((await listInvites(db, alice)).map((i) => i.id)).toEqual([sooner, later]);
    expect((await listInvites(db, alice))[0]).toMatchObject({ isHost: true, yesCount: 2 });
    expect(await listInvites(db, bob)).toEqual([]);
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
      await joinPoll(db, id, carol);
      const [first, second] = bobView.candidates;
      await answerPoll(db, id, bob, { answers: { [first.id]: 'yes', [second.id]: 'no' } });
      await answerPoll(db, id, carol, { answers: { [first.id]: 'no', [second.id]: 'yes' } });
      return { id, first };
    };

    it('carries the time and the people over, already coming if they said yes to it', async () => {
      const { id: pollId, first } = await lockedPoll();
      expect(await statusOf(createInvite(db, alice, { fromPollId: pollId }))).toBe(409); // not locked
      await lockPoll(db, pollId, alice, { candidateId: first.id });
      expect(await statusOf(createInvite(db, bob, { fromPollId: pollId }))).toBe(403);
      const { id } = await createInvite(db, alice, { fromPollId: pollId, where: 'Our place' });
      const page = await getInvitePublic(db, id);
      expect(page.title).toBe('Board games');
      expect(page.startsAt).toBe(first.startsAt);
      expect(page.coming).toEqual(['Alice', 'Bob']);
      const host = await getInviteForHost(db, id, alice);
      expect(host.fromPollId).toBe(pollId);
      expect(Object.fromEntries(host.guests.map((g) => [g.name, g.answer]))).toEqual({
        Alice: 'yes',
        Bob: 'yes',
        Carol: null,
      });
      // Carol finds it in her list without ever opening the link,
      expect((await listInvites(db, carol)).map((i) => i.id)).toEqual([id]);
      // and answering with the email she used on the poll fills in her own line.
      await rsvpInvite(db, mail(), id, { name: 'Carol', email: 'carol@test.dev', answer: 'maybe' });
      expect((await getInviteForHost(db, id, alice)).guests).toHaveLength(3);
      expect((await listInvites(db, carol))[0].myAnswer).toBe('maybe');
    });
  });
});
