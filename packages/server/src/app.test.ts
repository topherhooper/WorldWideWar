import { beforeEach, describe, expect, it } from 'vitest';

import { emulatorDb, clearFirestore, stubVerifiers, TEST_UNSUB_SECRET } from './testing.js';
import { unsubSigner } from './unsub.js';
import { LogMailer } from './mailer.js';
import type { AuthedUser } from './games.js';
import { buildApp } from './app.js';
import { LogPusher } from './pusher.js';
import { usersCol } from './store.js';

const alice: AuthedUser = { uid: 'u-alice', name: 'Alice', email: 'alice@test.dev' };
const bob: AuthedUser = { uid: 'u-bob', name: 'Bob', email: 'bob@test.dev' };

const H = (t: string) => ({ authorization: `Bearer ${t}` });

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('http app', () => {
  const db = emulatorDb();
  let mailer: LogMailer;
  let pusher: LogPusher;
  let app: ReturnType<typeof buildApp>;
  beforeEach(async () => {
    await clearFirestore();
    mailer = new LogMailer();
    pusher = new LogPusher();
    app = buildApp({
      db,
      mailer,
      pusher,
      verifiers: stubVerifiers({ 'tok-a': alice, 'tok-b': bob }),
      baseUrl: 'http://x',
      signer: unsubSigner(TEST_UNSUB_SECRET),
    });
  });

  // Verbatim the body the pre-preset bundle posts, extra fields and all. That
  // client stays live in loaded tabs across a deploy, and the route casts the
  // body rather than validating it — this fails the day someone adds a schema
  // that rejects unknown keys, which is exactly when we would want to know.
  it('creates a game from a pre-preset client body', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/games',
      headers: H('tok-a'),
      payload: { playerCount: 4, contest: 'tiers', turnCap: 25 },
    });
    expect(create.statusCode).toBe(200);
    const { id } = create.json<{ id: string }>();
    const view = await app.inject({ method: 'GET', url: `/api/games/${id}`, headers: H('tok-a') });
    expect(view.json<{ presetId: string }>().presetId).toBe('tiers');
  });

  it('plays a full lifecycle over HTTP', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/games',
      headers: H('tok-a'),
      payload: { presetId: 'pact' },
    });
    expect(create.statusCode).toBe(200);
    const { id } = create.json<{ id: string }>();

    const config = await app.inject({
      method: 'POST',
      url: `/api/games/${id}/config`,
      headers: H('tok-a'),
      payload: { playerCount: 2, turnMinutes: 60 },
    });
    expect(config.statusCode).toBe(200);

    const join = await app.inject({
      method: 'POST',
      url: `/api/games/${id}/join`,
      headers: H('tok-b'),
    });
    expect(join.statusCode).toBe(200);
    expect(join.json<{ status: string }>().status).toBe('active');

    const list = await app.inject({ method: 'GET', url: '/api/games', headers: H('tok-a') });
    expect(list.json<{ id: string }[]>().map((g) => g.id)).toContain(id);

    const lockA = await app.inject({
      method: 'PUT',
      url: `/api/games/${id}/orders`,
      headers: H('tok-a'),
      payload: { orders: { slot: 0, pledge: 1, deploys: [], units: [] }, locked: true },
    });
    expect(lockA.statusCode).toBe(200);
    expect(lockA.json<{ resolved: boolean }>().resolved).toBe(false);

    const lockB = await app.inject({
      method: 'PUT',
      url: `/api/games/${id}/orders`,
      headers: H('tok-b'),
      payload: { orders: { slot: 1, pledge: 0, deploys: [], units: [] }, locked: true },
    });
    expect(lockB.json<{ resolved: boolean }>().resolved).toBe(true);

    const report = await app.inject({
      method: 'GET',
      url: `/api/games/${id}/reports/1`,
      headers: H('tok-a'),
    });
    expect(report.statusCode).toBe(200);
    expect(report.json<{ pacts: unknown[] }>().pacts.length).toBeGreaterThan(0);
    expect(report.body).not.toContain('seed');

    const missing = await app.inject({
      method: 'GET',
      url: `/api/games/${id}/reports/7`,
      headers: H('tok-a'),
    });
    expect(missing.statusCode).toBe(404);
  });

  it('exposes lobby config over HTTP', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/games',
      headers: H('tok-a'),
      payload: { presetId: 'pact' },
    });
    const { id } = create.json<{ id: string }>();
    const config = await app.inject({
      method: 'POST',
      url: `/api/games/${id}/config`,
      headers: H('tok-a'),
      payload: { turnCap: 15, turnMinutes: 30 },
    });
    expect(config.statusCode).toBe(200);
    expect(config.json<{ turnCap: number; turnMinutes: number }>()).toMatchObject({
      turnCap: 15,
      turnMinutes: 30,
    });
    const denied = await app.inject({
      method: 'POST',
      url: `/api/games/${id}/config`,
      headers: H('tok-b'),
      payload: { turnCap: 20 },
    });
    expect(denied.statusCode).toBe(403);
  });

  it('rejects unauthenticated requests', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/games' })).statusCode).toBe(401);
  });

  it('guards the tick route', async () => {
    expect((await app.inject({ method: 'POST', url: '/internal/tick' })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/internal/tick', headers: H('tick-ok') });
    expect(ok.statusCode).toBe(200);
  });

  it('serves health', async () => {
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
  });

  describe('preferences', () => {
    const ALL_ON = { turnResolved: true, gameOver: true, reminder: true };

    it('starts every kind on', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/prefs', headers: H('tok-a') });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(ALL_ON);
    });

    it('round-trips a partial update', async () => {
      const put = await app.inject({
        method: 'PUT',
        url: '/api/prefs',
        headers: H('tok-a'),
        payload: { reminder: false },
      });
      expect(put.statusCode).toBe(200);
      expect(put.json()).toEqual({ ...ALL_ON, reminder: false });

      const get = await app.inject({ method: 'GET', url: '/api/prefs', headers: H('tok-a') });
      expect(get.json()).toEqual({ ...ALL_ON, reminder: false });
    });

    it('keeps one player out of another player’s preferences', async () => {
      await app.inject({
        method: 'PUT',
        url: '/api/prefs',
        headers: H('tok-a'),
        payload: { reminder: false },
      });
      const bobPrefs = await app.inject({ method: 'GET', url: '/api/prefs', headers: H('tok-b') });
      expect(bobPrefs.json()).toEqual(ALL_ON);
    });

    it('rejects unknown keys and non-boolean values', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/prefs',
        headers: H('tok-a'),
        payload: { reminder: 'nope', evil: true },
      });
      expect(res.statusCode).toBe(400);
    });

    it('requires authentication', async () => {
      expect((await app.inject({ method: 'GET', url: '/api/prefs' })).statusCode).toBe(401);
    });
  });

  describe('push', () => {
    const post = (url: string, token: string, payload?: object) =>
      app.inject({
        method: 'POST',
        url,
        headers: H(token),
        ...(payload !== undefined ? { payload } : {}),
      });
    const stored = async (uid: string): Promise<string[] | undefined> =>
      (await usersCol(db).doc(uid).get()).data()?.pushTokens;

    it('stores one token however many times it registers', async () => {
      await post('/api/push/register', 'tok-a', { token: 'dev1' });
      const res = await post('/api/push/register', 'tok-a', { token: 'dev1' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
      expect(await stored(alice.uid)).toEqual(['dev1']);
    });

    it('removes a token on unregister', async () => {
      await post('/api/push/register', 'tok-a', { token: 'dev1' });
      await post('/api/push/register', 'tok-a', { token: 'dev2' });
      const res = await post('/api/push/unregister', 'tok-a', { token: 'dev1' });
      expect(res.statusCode).toBe(200);
      expect(await stored(alice.uid)).toEqual(['dev2']);
    });

    it.each([
      ['an empty body', {}],
      ['a non-string token', { token: 3 }],
      ['a 5000-character token', { token: 'x'.repeat(5000) }],
    ])('rejects %s', async (_name, payload) => {
      expect((await post('/api/push/register', 'tok-a', payload)).statusCode).toBe(400);
    });

    it('keeps one player’s devices out of another’s doc', async () => {
      await post('/api/push/register', 'tok-a', { token: 'dev1' });
      expect(await stored(bob.uid)).toBeUndefined();
    });

    it('answers a test with no devices with 409', async () => {
      expect((await post('/api/push/test', 'tok-a')).statusCode).toBe(409);
    });

    it('sends a test to the caller’s device and reports one sent', async () => {
      await post('/api/push/register', 'tok-a', { token: 'dev1' });
      const res = await post('/api/push/test', 'tok-a');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 1 });
      expect(pusher.sent).toHaveLength(1);
      expect(pusher.sent[0].msg.link).toBe('http://x/settings');
      expect(pusher.sent[0].msg.title).toContain('play.topherhooper');
      expect(pusher.sent[0].msg.body).toMatch(/^Hi Alice, /);
    });

    it('requires authentication', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/push/register',
        payload: { token: 't' },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('polls', () => {
    const future = (days: number) => ({
      startsAt: new Date(Date.now() + days * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + days * 86_400_000 + 3_600_000).toISOString(),
    });
    const create = () =>
      app.inject({
        method: 'POST',
        url: '/api/polls',
        headers: H('tok-a'),
        payload: { title: 'Games', candidates: [future(2), future(3)] },
      });

    it('serves the preview with no token, and nothing else', async () => {
      const { id } = (await create()).json<{ id: string }>();
      const preview = await app.inject({ method: 'GET', url: `/api/polls/${id}/preview` });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({ title: 'Games', organizerName: 'Alice' });
      for (const [method, url] of [
        ['GET', '/api/polls'],
        ['POST', '/api/polls'],
        ['GET', '/api/polls/past-members'],
        ['GET', `/api/polls/${id}`],
        ['POST', `/api/polls/${id}/join`],
        ['PUT', `/api/polls/${id}/answer`],
        ['POST', `/api/polls/${id}/lock`],
        ['DELETE', `/api/polls/${id}`],
      ] as const) {
        const res = await app.inject({ method, url });
        expect([method, url, res.statusCode]).toEqual([method, url, 401]);
      }
    });

    it('does not read "past-members" as a poll id', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/polls/past-members',
        headers: H('tok-a'),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });

    it('runs create, join, answer and lock over HTTP', async () => {
      const { id } = (await create()).json<{ id: string }>();
      const joined = await app.inject({
        method: 'POST',
        url: `/api/polls/${id}/join`,
        headers: H('tok-b'),
      });
      expect(joined.statusCode).toBe(200);
      const view = joined.json<{ candidates: { id: string }[] }>();
      const answers = Object.fromEntries(view.candidates.map((c) => [c.id, 'yes']));
      const answered = await app.inject({
        method: 'PUT',
        url: `/api/polls/${id}/answer`,
        headers: H('tok-b'),
        payload: { answers },
      });
      expect(answered.statusCode).toBe(200);
      const notOrganizer = await app.inject({
        method: 'POST',
        url: `/api/polls/${id}/lock`,
        headers: H('tok-b'),
        payload: { candidateId: view.candidates[0].id },
      });
      expect(notOrganizer.statusCode).toBe(403);
      const locked = await app.inject({
        method: 'POST',
        url: `/api/polls/${id}/lock`,
        headers: H('tok-a'),
        payload: { candidateId: view.candidates[0].id },
      });
      expect(locked.json()).toMatchObject({ status: 'locked' });
    });
  });

  describe('unsubscribe', () => {
    const sig = unsubSigner(TEST_UNSUB_SECRET).sign(alice.uid);
    const link = `/unsubscribe?u=${alice.uid}&s=${encodeURIComponent(sig)}`;

    const prefsOf = async (token: string) =>
      (await app.inject({ method: 'GET', url: '/api/prefs', headers: H(token) })).json();

    it('turns every kind off on POST, without a login', async () => {
      const res = await app.inject({ method: 'POST', url: link });
      expect(res.statusCode).toBe(200);
      expect(await prefsOf('tok-a')).toEqual({
        turnResolved: false,
        gameOver: false,
        reminder: false,
      });
    });

    it('shows a confirmation page on GET but changes nothing', async () => {
      const res = await app.inject({ method: 'GET', url: link });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain('Unsubscribe');
      // Mail scanners prefetch every link in an email; a mutating GET would
      // unsubscribe players who never clicked.
      expect(await prefsOf('tok-a')).toEqual({
        turnResolved: true,
        gameOver: true,
        reminder: true,
      });
    });

    it('explains a broken link in HTML, not JSON', async () => {
      // Mail clients wrap and truncate long URLs, so real people land here.
      const res = await app.inject({ method: 'GET', url: '/unsubscribe?u=u-alice&s=truncated' });
      expect(res.statusCode).toBe(400);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).not.toContain('{"error"');
      expect(res.body).toContain('/settings');
    });

    it('explains a broken POST in HTML too', async () => {
      const res = await app.inject({ method: 'POST', url: '/unsubscribe?u=u-alice&s=truncated' });
      expect(res.statusCode).toBe(400);
      expect(res.headers['content-type']).toContain('text/html');
    });

    it('still answers api routes with json', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/games' });
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.json()).toHaveProperty('error');
    });

    it('rejects a signature that does not match the uid', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/unsubscribe?u=${bob.uid}&s=${encodeURIComponent(sig)}`,
      });
      expect(res.statusCode).toBe(400);
      expect(await prefsOf('tok-b')).toEqual({
        turnResolved: true,
        gameOver: true,
        reminder: true,
      });
    });

    it('accepts the form-encoded POST that the confirm page and Gmail send', async () => {
      const res = await app.inject({
        method: 'POST',
        url: link,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'List-Unsubscribe=One-Click',
      });
      expect(res.statusCode).toBe(200);
      expect(await prefsOf('tok-a')).toEqual({
        turnResolved: false,
        gameOver: false,
        reminder: false,
      });
    });

    it('reads credentials from a form-encoded body when the URL has none', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/unsubscribe',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ u: alice.uid, s: sig }).toString(),
      });
      expect(res.statusCode).toBe(200);
      expect(await prefsOf('tok-a')).toEqual({
        turnResolved: false,
        gameOver: false,
        reminder: false,
      });
    });

    it('rejects a missing signature', async () => {
      expect(
        (await app.inject({ method: 'POST', url: `/unsubscribe?u=${alice.uid}` })).statusCode,
      ).toBe(400);
    });
  });
});
