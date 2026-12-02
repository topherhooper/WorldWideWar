import { beforeEach, describe, expect, it } from 'vitest';

import { createGame, HttpError, type AuthedUser } from './games.js';
import {
  cancelInvite,
  createInvite,
  getInviteForHost,
  getInvitePublic,
  inviteForGame,
  listInvites,
  rsvpInvite,
} from './invites.js';
import { LogMailer } from './mailer.js';
import { createPartyGame, takePartySeat } from './party.js';
import { answerPoll, createPoll, getPollView, joinPoll, lockPoll } from './polls.js';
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
    expect(first.invite.you).toEqual({
      name: 'Dana',
      email: 'dana@friends.test',
      answer: 'maybe',
      plus: 0,
    });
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
    // and as a calendar file, which is what a mail client turns into an event card
    expect(sent.attachments).toHaveLength(1);
    const ics = sent.attachments?.[0];
    expect(ics?.filename).toBe('invite.ics');
    expect(ics?.contentType).toContain('text/calendar');
    const lines = (ics?.content ?? '').split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('METHOD:PUBLISH');
    expect(lines).toContain(
      `UID:${id}@quorum.test`.replace('quorum.test', 'quorum.topherhooper.com'),
    );
    expect(lines).toContain('SUMMARY:Game night');
    expect(lines).toContain('LOCATION:Our place');
    expect(lines.find((l) => l.startsWith('DTSTART:'))).toMatch(/^DTSTART:\d{8}T\d{6}Z$/);
    // two hours when the host gave no end
    const at = (k: string) => (lines.find((l) => l.startsWith(k)) ?? '').slice(k.length);
    const parse = (s: string) =>
      Date.UTC(
        +s.slice(0, 4),
        +s.slice(4, 6) - 1,
        +s.slice(6, 8),
        +s.slice(9, 11),
        +s.slice(11, 13),
      );
    expect(parse(at('DTEND:')) - parse(at('DTSTART:'))).toBe(2 * HOUR);
    expect(lines.every((l) => Buffer.byteLength(l, 'utf8') <= 75)).toBe(true);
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
    expect(sent.attachments).toBeUndefined();
    // commas, semicolons and line breaks are escaped in the calendar file
    await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
    const ics = mailer.sent[1].attachments?.[0].content ?? '';
    expect(ics).toContain('SUMMARY:Fish & <chips>');
    expect(ics).toContain('LOCATION:The "Anchor"');
    const { id: other } = await createInvite(db, alice, {
      title: 'Tea, cake; talk',
      startsAt: iso(48 * HOUR),
      note: 'Line one\nLine two',
    });
    await rsvpInvite(db, mail(), other, { ...dana, answer: 'maybe' });
    const second = mailer.sent[2].attachments?.[0].content ?? '';
    expect(second).toContain('SUMMARY:Tea\\, cake\\; talk');
    expect(second).toContain('DESCRIPTION:Line one\\nLine two');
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
      plus: 0,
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

  describe('an invite for a game', () => {
    const forGame = async (host: AuthedUser, gameId: string) =>
      createInvite(db, host, {
        title: 'Murder at ours',
        startsAt: iso(48 * HOUR),
        timeZone: 'America/Chicago',
        forGameId: gameId,
      });

    it('says which game it is for, and the lobby can find it', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'together' });
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: null });

      const { id } = await forGame(alice, gameId);
      const { game } = await getInvitePublic(db, id);
      expect(game).toMatchObject({
        id: gameId,
        kind: 'party',
        mode: 'together',
        presetId: null,
        name: 'Bedtime Mystery',
      });
      // Described for a guest: something to picture, something to bring, and how to play.
      expect(game?.blurb).toContain('Sleeping Beauty');
      expect(game?.bring).toContain('phone');
      expect(game?.steps.length).toBeGreaterThan(2);
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: id, pollId: null });
    });

    it('is only the host of the game who can make one, and the game has to exist', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      expect(await statusOf(forGame(bob, gameId))).toBe(403);
      expect(await statusOf(forGame(alice, 'no-such-game'))).toBe(404);
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: null });
    });

    it('stops showing in the lobby once it is cancelled', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      const { id } = await forGame(alice, gameId);
      await cancelInvite(db, id, alice);
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: null });
    });

    it('points someone who is coming at their seat in the confirmation mail', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      const { id } = await forGame(alice, gameId);
      const withPlay = { ...mail(), playUrl: 'https://play.test' };
      await rsvpInvite(db, withPlay, id, { ...dana, answer: 'yes' });
      expect(mailer.sent[0].text).toContain('Dinner Party Mystery');
      expect(mailer.sent[0].text).toContain(`https://play.test/g/${gameId}`);
      await rsvpInvite(db, withPlay, id, { name: 'Eve', email: 'eve@friends.test', answer: 'no' });
      expect(mailer.sent[1].text).not.toContain('https://play.test/g/');
    });

    it('tells the lobby who has a seat: by account, by email, or by the name the host typed', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      const { id } = await forGame(alice, gameId);
      await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
      // Bob answers with a different name from his Google one, but the same email.
      await rsvpInvite(db, mail(), id, { name: 'Bobby', email: 'BOB@test.dev', answer: 'yes' });
      await rsvpInvite(db, mail(), id, { name: 'Eve', email: 'eve@friends.test', answer: 'yes' });

      // The host has a seat from making the game; nobody else does yet.
      expect((await inviteForGame(db, gameId)).seatedNames).toEqual(['Alice']);

      await takePartySeat(db, gameId, bob, { dependents: [] });
      // Dana has no account: the host seats her on the host's own phone.
      await takePartySeat(db, gameId, alice, { dependents: [{ name: ' dana ', young: false }] });
      expect((await inviteForGame(db, gameId)).seatedNames.sort()).toEqual([
        'Alice',
        'Bobby',
        'Dana',
      ]);
    });

    it('describes the game to the lobby whether or not anything has been sent', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      expect(await inviteForGame(db, gameId)).toMatchObject({
        inviteId: null,
        pollId: null,
        seatedNames: [],
        game: { id: gameId, name: 'Dinner Party Mystery' },
      });
      expect(await statusOf(inviteForGame(db, 'no-such-game'))).toBe(404);
    });

    it('a poll started for a game carries the game through to the invite', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      const candidates = [
        { startsAt: iso(48 * HOUR), endsAt: iso(52 * HOUR) },
        { startsAt: iso(72 * HOUR), endsAt: iso(76 * HOUR) },
      ];
      // Only the game's host can hang a poll on it.
      expect(
        await statusOf(createPoll(db, bob, { title: 'When?', candidates, forGameId: gameId })),
      ).toBe(403);
      const { id: pollId } = await createPoll(db, alice, {
        title: 'Mystery dinner: when?',
        candidates,
        forGameId: gameId,
      });
      const poll = await getPollView(db, pollId, alice);
      expect(poll.game).toMatchObject({ id: gameId, name: 'Dinner Party Mystery' });
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: null, pollId });

      await lockPoll(db, pollId, alice, { candidateId: poll.candidates[0].id });
      // Locked, the poll is no longer what the lobby is waiting on,
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: null, pollId: null });
      // and the invite made from it is for the game without being told again.
      const { id } = await createInvite(db, alice, { fromPollId: pollId });
      expect((await getInvitePublic(db, id)).game).toMatchObject({ id: gameId });
      expect(await inviteForGame(db, gameId)).toMatchObject({ inviteId: id });
    });

    it('puts how to play in the confirmation mail of someone who might come', async () => {
      const gameId = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      const { id } = await forGame(alice, gameId);
      const withPlay = { ...mail(), playUrl: 'https://play.test' };
      await rsvpInvite(db, withPlay, id, { ...dana, answer: 'maybe' });
      expect(mailer.sent[0].text).toContain('How to play Dinner Party Mystery:');
      expect(mailer.sent[0].text).toMatch(/\n1\. When everyone is there/);
      expect(mailer.sent[0].html).toContain('How to play Dinner Party Mystery');
      await rsvpInvite(db, withPlay, id, { name: 'Eve', email: 'eve@friends.test', answer: 'no' });
      expect(mailer.sent[1].text).not.toContain('How to play');
    });

    it('describes how the game is played, so an invitation can start out that shape', async () => {
      const party = await createPartyGame(db, alice, { kind: 'party', mode: 'traitor' });
      expect((await inviteForGame(db, party)).game.plan).toMatchObject({
        online: false,
        days: null,
        hours: 3,
        title: 'Mystery dinner',
      });
      const war = await createGame(db, alice, { presetId: 'pact' });
      const plan = (await inviteForGame(db, war)).game.plan;
      // A turn a day for ten turns: ten days, apart, a couple of minutes each.
      expect(plan).toMatchObject({ online: true, days: 10, hours: null });
      expect(plan.title).toBe('Alliances: a 10-day game');
      const quick = await createGame(db, alice, { presetId: 'pact-blitz' });
      expect((await inviteForGame(db, quick)).game.plan).toMatchObject({
        online: true,
        days: null,
        hours: 8,
      });
    });

    it('leaves an ordinary invite with no game', async () => {
      expect((await getInvitePublic(db, await make())).game).toBeNull();
    });
  });

  describe('a flexible invite', () => {
    const base = {
      title: 'Ten days of war',
      startsAt: iso(48 * HOUR),
      timeZone: 'America/Chicago',
    };

    it('can be online, over several days, and say how much time it takes', async () => {
      const { id } = await createInvite(db, alice, {
        ...base,
        online: true,
        link: 'https://meet.example.test/abc',
        days: 10,
        takes: 'A couple of minutes a day',
        where: 'ignored when online',
        endsAt: iso(50 * HOUR),
      });
      const page = await getInvitePublic(db, id);
      expect(page).toMatchObject({
        online: true,
        link: 'https://meet.example.test/abc',
        days: 10,
        takes: 'A couple of minutes a day',
        where: '',
        endsAt: null,
      });
      await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes' });
      const text = mailer.sent[0].text;
      expect(text).toContain('then for about 10 days');
      expect(text).toContain('Where: Online');
      expect(text).toContain('Link: https://meet.example.test/abc');
      expect(text).toContain('Takes: A couple of minutes a day');
    });

    it('refuses a link that is not https, and a run that is not 2 to 60 days', async () => {
      const bad = (extra: object) => statusOf(createInvite(db, alice, { ...base, ...extra }));
      expect(await bad({ online: true, link: 'http://meet.example.test' })).toBe(400);
      expect(await bad({ online: true, link: 'javascript:alert(1)' })).toBe(400);
      expect(await bad({ days: 1 })).toBe(400);
      expect(await bad({ days: 61 })).toBe(400);
      expect(await bad({ days: 2.5 })).toBe(400);
      // A link is only kept for something online.
      const { id } = await createInvite(db, alice, {
        ...base,
        link: 'https://x.test',
        where: 'Ours',
      });
      expect(await getInvitePublic(db, id)).toMatchObject({
        online: false,
        link: '',
        where: 'Ours',
      });
    });

    it('an ordinary invite reads as one sitting at a place', async () => {
      expect(await getInvitePublic(db, await make())).toMatchObject({
        online: false,
        link: '',
        days: null,
        takes: '',
      });
    });

    it('a guest can bring people, and the host sees how many', async () => {
      const id = await make();
      const first = await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes', plus: 2 });
      expect(first.invite.coming).toEqual(['Alice', 'Dana']);
      expect(first.invite.comingPlus).toEqual([0, 2]);
      expect(first.invite.you).toMatchObject({ plus: 2 });
      expect((await getInviteForHost(db, id, alice)).guests[1]).toMatchObject({
        name: 'Dana',
        plus: 2,
      });
      // Out of range is ignored, and changing to "no" brings nobody.
      await rsvpInvite(db, mail(), id, { ...dana, answer: 'yes', plus: 99, token: first.token });
      expect((await getInvitePublic(db, id)).comingPlus).toEqual([0, 2]);
      await rsvpInvite(db, mail(), id, { ...dana, answer: 'no', token: first.token });
      expect((await getInviteForHost(db, id, alice)).guests[1]).toMatchObject({ plus: 0 });
    });
  });
});
