import { beforeEach, describe, expect, it } from 'vitest';

import { emulatorDb, clearFirestore, createTestGame, testDeps } from './testing.js';
import { games } from './store.js';
import { LogMailer } from './mailer.js';
import {
  createGame,
  deleteGame,
  getView,
  joinGame,
  listGames,
  resolveNow,
  startGame,
  submitOrders,
  updateConfig,
  HttpError,
  type AuthedUser,
  pickStart,
  voteLobby,
  getHistory,
} from './games.js';

const alice: AuthedUser = { uid: 'u-alice', name: 'Alice', email: 'alice@test.dev' };
const bob: AuthedUser = { uid: 'u-bob', name: 'Bob', email: 'bob@test.dev' };
const carol: AuthedUser = { uid: 'u-carol', name: 'Carol', email: null };

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('games service', () => {
  const db = emulatorDb();
  beforeEach(clearFirestore);

  it('creates a lobby game from a preset', async () => {
    const id = await createGame(db, alice, { presetId: 'tiers-v2' });
    const view = await getView(db, id, alice);
    expect(view.status).toBe('lobby');
    expect(view.mySlot).toBe(0);
    expect(view.playerCount).toBe(4);
    expect(view.turnMinutes).toBe(60);
    expect(view.turnCap).toBe(8);
    expect(view.contest).toBe('tiers');
    expect(view.presetId).toBe('tiers-v2');
    expect(view.presetName).toBe('Quick Mind Readers');
    expect(view.rules.tiersPayout).toBe('income');
    expect(view.rules.plunderIncome).toBe(2); // blitz presets run the hotter economy
    expect(view.rules.neutralGrowthInterval).toBe(0);
    const seed = (await games(db).doc(id).get()).get('seed') as string;
    expect(JSON.stringify(view)).not.toContain(seed);
  });

  it('rejects unknown presets', async () => {
    await expect(createGame(db, alice, { presetId: 'ranked' })).rejects.toThrow(HttpError);
  });

  // The API deploys ahead of the web bundle, and a loaded tab keeps its old
  // JS until someone reloads. A client from before presets sends `contest`
  // and no presetId, so rejecting that payload would break "create game" for
  // every player who had not reloaded yet.
  it('accepts a pre-preset client payload, mapping contest to its preset', async () => {
    const id = await createGame(db, alice, { contest: 'tiers' });
    const view = await getView(db, id, alice);
    expect(view.presetId).toBe('tiers');
    expect(view.contest).toBe('tiers');
  });

  it('defaults a payload with neither presetId nor contest to pact', async () => {
    const id = await createGame(db, alice, {});
    const view = await getView(db, id, alice);
    expect(view.presetId).toBe('pact');
  });

  it('auto-starts when the last seat fills', async () => {
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    const view = await joinGame(db, id, bob);
    expect(view.status).toBe('active');
    expect(view.state).not.toBeNull();
    expect(view.deadlineAt).not.toBeNull();
    expect(view.mySlot).toBe(1);
  });

  it('rejects joining twice', async () => {
    const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
    await expect(joinGame(db, id, alice)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('creator starts early; empty seats become bots', async () => {
    const id = await createTestGame(db, alice, { playerCount: 4, turnMinutes: 60 });
    await joinGame(db, id, bob);
    const view = await startGame(db, id, alice);
    expect(view.status).toBe('active');
    expect(view.seats.filter((s) => s.isBot)).toHaveLength(2);
    expect(view.seats.every((s) => s.taken)).toBe(true);
  });

  it('only the creator starts', async () => {
    const id = await createTestGame(db, alice, { playerCount: 4, turnMinutes: 60 });
    await joinGame(db, id, bob);
    await expect(startGame(db, id, bob)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('stores draft orders and reports warnings without blocking', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob);
    const bad = { slot: 0, pledge: null, deploys: [{ to: 9999, count: 1 }], units: [] };
    const res = await submitOrders(testDeps(db, mailer), id, alice, {
      orders: bad,
      locked: false,
    });
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.resolved).toBe(false);
    expect(res.view.myOrders).toEqual(bad);
    expect(res.view.lockedSlots).toEqual([]);
  });

  it('resolves early when the last human locks', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob);
    const a = await submitOrders(testDeps(db, mailer), id, alice, {
      orders: { slot: 0, pledge: null, deploys: [], units: [] },
      locked: true,
    });
    expect(a.resolved).toBe(false);
    expect(a.view.lockedSlots).toEqual([0]);
    const b = await submitOrders(testDeps(db, mailer), id, bob, {
      orders: { slot: 1, pledge: null, deploys: [], units: [] },
      locked: true,
    });
    expect(b.resolved).toBe(true);
    expect(b.view.turn).toBe(2);
    expect(b.view.latestReport?.turn).toBe(1);
  });

  it('a locked player can unlock and edit until the turn resolves', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob);
    const orders = { slot: 0, pledge: null, deploys: [], units: [] };
    const lockedRes = await submitOrders(testDeps(db, mailer), id, alice, {
      orders,
      locked: true,
    });
    expect(lockedRes.view.lockedSlots).toEqual([0]);

    const unlocked = await submitOrders(testDeps(db, mailer), id, alice, {
      orders,
      locked: false,
    });
    expect(unlocked.resolved).toBe(false);
    expect(unlocked.view.myLocked).toBe(false);
    expect(unlocked.view.lockedSlots).toEqual([]);
    expect(unlocked.view.turn).toBe(1);

    // Re-locking still resolves once the whole table is in.
    await submitOrders(testDeps(db, mailer), id, alice, { orders, locked: true });
    const b = await submitOrders(testDeps(db, mailer), id, bob, {
      orders: { slot: 1, pledge: null, deploys: [], units: [] },
      locked: true,
    });
    expect(b.resolved).toBe(true);
    expect(b.view.turn).toBe(2);
  });

  it('creator resolves the turn early; unlocked drafts still count', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob);
    await submitOrders(testDeps(db, mailer), id, alice, {
      orders: { slot: 0, pledge: null, deploys: [], units: [] },
      locked: false,
    });
    const view = await resolveNow(testDeps(db, mailer), id, alice);
    expect(view.turn).toBe(2);
    expect(view.latestReport?.turn).toBe(1);
  });

  it('only the creator resolves early, and only while active', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await expect(resolveNow(testDeps(db, mailer), id, alice)).rejects.toMatchObject({
      statusCode: 409,
    });
    await joinGame(db, id, bob);
    await expect(resolveNow(testDeps(db, mailer), id, bob)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('rejects orders from non-players', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob);
    const carol: AuthedUser = { uid: 'u-carol', name: 'Carol', email: null };
    await expect(
      submitOrders(testDeps(db, mailer), id, carol, {
        orders: { slot: 0, pledge: null, deploys: [], units: [] },
        locked: false,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('lists my games', async () => {
    const id = await createTestGame(db, alice, { playerCount: 4, turnMinutes: 60 });
    expect((await listGames(db, alice)).map((g) => g.id)).toContain(id);
    expect(await listGames(db, bob)).toEqual([]);
  });

  it('only the creator deletes a game, and it vanishes for everyone', async () => {
    const mailer = new LogMailer();
    const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
    await joinGame(db, id, bob); // auto-starts; both players now list it
    await submitOrders(testDeps(db, mailer), id, alice, {
      orders: { slot: 0, pledge: null, deploys: [], units: [] },
      locked: false,
    });

    await expect(deleteGame(db, id, bob)).rejects.toMatchObject({ statusCode: 403 });
    await deleteGame(db, id, alice);

    expect((await games(db).doc(id).get()).exists).toBe(false);
    expect(await listGames(db, alice)).toEqual([]);
    expect(await listGames(db, bob)).toEqual([]);
    await expect(getView(db, id, alice)).rejects.toMatchObject({ statusCode: 404 });
    await expect(deleteGame(db, id, alice)).rejects.toMatchObject({ statusCode: 404 });
  });

  describe('updateConfig', () => {
    it('creator retunes players, turn length and cap; rules and map follow', async () => {
      const id = await createTestGame(db, alice, { playerCount: 4, turnMinutes: 60 });
      const view = await updateConfig(db, id, alice, {
        playerCount: 6,
        turnMinutes: 45,
        turnCap: 15,
      });
      expect(view.playerCount).toBe(6);
      expect(view.turnMinutes).toBe(45);
      expect(view.turnCap).toBe(15);
      expect(view.rules.stormFirstWave).toBe(6); // rebuilt for the new cap
      expect(view.map.playerCount).toBe(6); // map regenerated
      expect(view.seats).toHaveLength(6);
      expect(view.seats[0].taken).toBe(true); // creator kept their seat
    });

    it('rejects non-creators, non-lobby games, and out-of-bounds values', async () => {
      const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
      await expect(updateConfig(db, id, bob, { turnCap: 15 })).rejects.toThrow(HttpError);
      await expect(updateConfig(db, id, alice, { playerCount: 1 })).rejects.toThrow(HttpError);
      await expect(updateConfig(db, id, alice, { playerCount: 13 })).rejects.toThrow(HttpError);
      await expect(updateConfig(db, id, alice, { turnMinutes: 4 })).rejects.toThrow(HttpError);
      await expect(updateConfig(db, id, alice, { turnCap: 4 })).rejects.toThrow(HttpError);
      await expect(updateConfig(db, id, alice, { turnCap: 51 })).rejects.toThrow(HttpError);
      await joinGame(db, id, bob); // fills the last seat — game activates
      await expect(updateConfig(db, id, alice, { turnCap: 15 })).rejects.toThrow(HttpError);
    });

    it('never unseats anyone: shrinking below an occupied index is refused', async () => {
      const id = await createTestGame(db, alice, { playerCount: 4, turnMinutes: 60 });
      await joinGame(db, id, bob); // seat 1
      await joinGame(db, id, carol); // seat 2
      await expect(updateConfig(db, id, alice, { playerCount: 2 })).rejects.toThrow(HttpError);
      const view = await updateConfig(db, id, alice, { playerCount: 3 });
      expect(view.seats.map((s) => s.taken)).toEqual([true, true, true]);
    });
  });

  describe('real maps', () => {
    const named = (view: { map: { territories: { id: number; name: string }[] } }, name: string) =>
      view.map.territories.find((t) => t.name === name)?.id as number;

    it('a new game is on the United States, and the host can move it to another map', async () => {
      const id = await createGame(db, alice, { presetId: 'pact' });
      const view = await getView(db, id, alice);
      expect(view.mapId).toBe('us');
      expect(view.map.territories).toHaveLength(48);
      expect(view.picks).toEqual([null, null, null, null]);

      const europe = await updateConfig(db, id, alice, { mapId: 'europe' });
      expect(europe.mapId).toBe('europe');
      expect(europe.map.territories.some((t) => t.name === 'France')).toBe(true);
      await expect(updateConfig(db, id, alice, { mapId: 'atlantis' })).rejects.toThrow(HttpError);
    });

    it('seats only as many as the map takes, and resizes the table when the map changes', async () => {
      const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
      await expect(updateConfig(db, id, alice, { playerCount: 9 })).rejects.toThrow(
        /2 to 8 players/,
      );
      // Tennessee needs four at least: the table grows to fit.
      const tn = await updateConfig(db, id, alice, { mapId: 'tennessee' });
      expect(tn.playerCount).toBe(4);
      expect(tn.map.playerCount).toBe(4);
      expect(tn.map.territories).toHaveLength(95);
    });

    it('lets seated players name up to three places, and refuses nothing for being wanted', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      await joinGame(db, id, bob);
      const lobby = await getView(db, id, alice);
      const [tn, ky, ca, me] = ['Tennessee', 'Kentucky', 'California', 'Maine'].map((n) =>
        named(lobby, n),
      ) as [number, number, number, number];
      expect([...lobby.draftOrder].sort()).toEqual([0, 1, 2]);

      const picked = await pickStart(db, id, alice, { territories: [tn, ca] });
      expect(picked.picks).toEqual([tn, null, null]);
      expect(picked.myChoices).toEqual([tn, ca]);
      // Bob may want the same place, and the one next door: clashes are settled at the start.
      const bobs = await pickStart(db, id, bob, { territories: [tn, ky, me] });
      expect(bobs.picks).toEqual([tn, tn, null]);
      expect(bobs.myChoices).toEqual([tn, ky, me]);
      // Each player sees only their own list.
      expect((await getView(db, id, alice)).myChoices).toEqual([tn, ca]);

      await expect(pickStart(db, id, carol, { territories: [ca] })).rejects.toThrow(HttpError); // not seated
      await expect(pickStart(db, id, bob, { territories: [tn, ky, me, ca] })).rejects.toThrow(
        /up to 3/,
      );
      await expect(pickStart(db, id, bob, { territories: [tn, tn] })).rejects.toThrow(HttpError);
      await expect(pickStart(db, id, bob, { territories: [999] })).rejects.toThrow(HttpError);
      // The one-place form older pages send still works, and an empty list takes it back.
      expect((await pickStart(db, id, bob, { territory: ca })).myChoices).toEqual([ca]);
      expect((await pickStart(db, id, bob, { territories: [] })).picks).toEqual([tn, null, null]);
      // Changing the map throws every list away.
      expect((await updateConfig(db, id, alice, { mapId: 'europe' })).picks).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('settles a clash in the draft order when the game starts', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      await joinGame(db, id, bob);
      const lobby = await getView(db, id, alice);
      const [tn, ca, me] = ['Tennessee', 'California', 'Maine'].map((n) => named(lobby, n)) as [
        number,
        number,
        number,
      ];
      await pickStart(db, id, alice, { territories: [tn, ca] });
      await pickStart(db, id, bob, { territories: [tn, me] });
      const view = await startGame(db, id, alice);
      const aliceFirst = lobby.draftOrder.indexOf(0) < lobby.draftOrder.indexOf(1);
      expect(view.state?.capital[0]).toBe(aliceFirst ? tn : ca);
      expect(view.state?.capital[1]).toBe(aliceFirst ? me : tn);
    });

    it('starts everyone where they picked, and places the rest apart from them', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      await joinGame(db, id, bob);
      const lobby = await getView(db, id, alice);
      const tn = named(lobby, 'Tennessee');
      const ca = named(lobby, 'California');
      await pickStart(db, id, alice, { territory: tn });
      await pickStart(db, id, bob, { territory: ca });

      const view = await startGame(db, id, alice);
      expect(view.status).toBe('active');
      expect(view.picks).toEqual([]);
      expect(view.map.starts[0]?.capital).toBe(tn);
      expect(view.map.starts[1]?.capital).toBe(ca);
      expect(view.state?.capital[0]).toBe(tn);
      expect(view.state?.capital[1]).toBe(ca);
      const third = view.map.starts[2]?.capital as number;
      expect(view.map.adjacency[third]).not.toContain(tn);
      expect(view.map.adjacency[third]).not.toContain(ca);
    });

    it('the host can start from a moment in history, where every seat is one of its powers', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      // The scenario belongs to its map.
      await expect(updateConfig(db, id, alice, { scenario: '1914' })).rejects.toThrow(
        /unknown scenario/,
      );
      const lobby = await updateConfig(db, id, alice, { mapId: 'europe', scenario: '1914' });
      expect(lobby.map.scenario?.name).toBe('The Great Powers');
      expect(lobby.map.scenario?.powers).toHaveLength(7);
      const [uk, es] = ['United Kingdom', 'Spain'].map((n) => named(lobby, n)) as [number, number];
      // Only a power can be asked for.
      await expect(pickStart(db, id, alice, { territories: [es] })).rejects.toThrow(HttpError);
      expect((await pickStart(db, id, alice, { territories: [uk] })).myChoices).toEqual([uk]);
      await joinGame(db, id, bob);

      const view = await startGame(db, id, alice);
      const powers = view.map.scenario?.powers.map((p) => p.territory) ?? [];
      expect(view.state?.capital[0]).toBe(uk);
      for (const capital of view.state?.capital ?? []) expect(powers).toContain(capital);
    });

    it('takes votes on the map, the catastrophe and the start, and leaves the choice to the host', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      await joinGame(db, id, bob);
      // A vote changes nothing but the tally.
      const voted = await voteLobby(db, id, bob, { map: 'europe' });
      expect(voted.mapId).toBe('us');
      expect(voted.votes).toEqual([{}, { map: 'europe' }, {}]);
      await voteLobby(db, id, bob, { catastrophe: 'dust-bowl', start: '1861' });
      const tally = await voteLobby(db, id, alice, { start: 'free' });
      expect(tally.votes).toEqual([
        { start: 'free' },
        { map: 'europe', catastrophe: 'dust-bowl', start: '1861' },
        {},
      ]);
      // Only what exists, and only from a seat.
      await expect(voteLobby(db, id, bob, { map: 'mars' })).rejects.toThrow(HttpError);
      await expect(voteLobby(db, id, bob, { catastrophe: 'black-death' })).rejects.toThrow(
        HttpError,
      );
      await expect(voteLobby(db, id, bob, { start: '1914' })).rejects.toThrow(HttpError);
      await expect(voteLobby(db, id, carol, { map: 'europe' })).rejects.toThrow(HttpError);

      // The host decides, and can choose the catastrophe outright.
      const chosen = await updateConfig(db, id, alice, { catastrophe: 'dust-bowl' });
      expect(chosen.map.catastrophe?.id).toBe('dust-bowl');
      // It stays chosen when the table changes size.
      const resized = await updateConfig(db, id, alice, { playerCount: 4 });
      expect(resized.map.catastrophe?.id).toBe('dust-bowl');
      await expect(updateConfig(db, id, alice, { catastrophe: 'black-death' })).rejects.toThrow(
        /unknown catastrophe/,
      );
      // On another map the votes about the old one are gone; the vote for a map stays.
      const moved = await updateConfig(db, id, alice, { mapId: 'europe' });
      expect(moved.votes[1]).toEqual({ map: 'europe' });
      expect(moved.votes[0]).toEqual({});
      expect((await voteLobby(db, id, bob, { map: null })).votes[1]).toEqual({});
    });

    it('lets the creator change which game it is from the lobby, and the table vote on it', async () => {
      // Made as Alliances by mistake; Mind Readers was wanted.
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      const before = await joinGame(db, id, bob);
      expect(before.presetId).toBe('pact');
      expect((await voteLobby(db, id, bob, { mode: 'tiers' })).votes[1]).toEqual({ mode: 'tiers' });
      await expect(voteLobby(db, id, bob, { mode: 'chess' })).rejects.toThrow(HttpError);
      await pickStart(db, id, bob, { territories: [named(before, 'Texas')] });

      const after = await updateConfig(db, id, alice, { presetId: 'tiers' });
      expect(after.presetId).toBe('tiers');
      expect(after.contest).toBe('tiers');
      expect(after.presetName).toBe('Mind Readers');
      // The board is the same one: seats, map and picks all stay.
      expect(after.mapId).toBe(before.mapId);
      expect(after.map.seed).toBe(before.map.seed);
      expect(after.seats.map((s) => s.name)).toEqual(before.seats.map((s) => s.name));
      expect(after.picks[1]).toBe(named(before, 'Texas'));
      // The pace is the new mode's own, unless one is named with it.
      expect(after.turnMinutes).toBe(1440);
      const quick = await updateConfig(db, id, alice, { presetId: 'pact-blitz', turnCap: 12 });
      expect(quick.turnMinutes).toBe(60);
      expect(quick.turnCap).toBe(12);
      expect(quick.rules.plunderIncome).toBe(2);
      // A vote for a mode outlives a change of map.
      expect((await updateConfig(db, id, alice, { mapId: 'europe' })).votes[1]).toEqual({
        mode: 'tiers',
      });
      await expect(updateConfig(db, id, alice, { presetId: 'chess' })).rejects.toThrow(
        /unknown preset/,
      );
      await expect(updateConfig(db, id, bob, { presetId: 'tiers' })).rejects.toThrow(HttpError);
    });

    it('goes back to a free draft when the map changes or the host says so', async () => {
      const id = await createTestGame(db, alice, { playerCount: 3, turnMinutes: 60 });
      await updateConfig(db, id, alice, { mapId: 'europe', scenario: '1914' });
      expect((await updateConfig(db, id, alice, { scenario: null })).map.scenario).toBeUndefined();
      await updateConfig(db, id, alice, { scenario: '1914' });
      expect((await updateConfig(db, id, alice, { mapId: 'us' })).map.scenario).toBeUndefined();
      // A scenario cannot seat more players than it has powers.
      await updateConfig(db, id, alice, { mapId: 'us', scenario: '1861', playerCount: 8 });
      await expect(
        updateConfig(db, id, alice, { mapId: 'europe', scenario: '1914', playerCount: 8 }),
      ).rejects.toThrow(HttpError);
    });

    it('a full table waits for the last pick once anyone has picked, then begins', async () => {
      const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
      const lobby = await getView(db, id, alice);
      await pickStart(db, id, alice, { territory: named(lobby, 'Tennessee') });
      // Bob fills the table but has not picked: the game holds for him.
      const seated = await joinGame(db, id, bob);
      expect(seated.status).toBe('lobby');
      const begun = await pickStart(db, id, bob, { territory: named(lobby, 'Maine') });
      expect(begun.status).toBe('active');
      expect(begun.state?.capital[1]).toBe(named(lobby, 'Maine'));
    });

    it('the host can still start a table that has not finished picking', async () => {
      const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60 });
      const lobby = await getView(db, id, alice);
      await pickStart(db, id, alice, { territory: named(lobby, 'Tennessee') });
      await joinGame(db, id, bob);
      const view = await startGame(db, id, alice);
      expect(view.status).toBe('active');
      expect(view.state?.capital[0]).toBe(named(lobby, 'Tennessee'));
    });
  });

  describe('the replay of a finished game', () => {
    it('is every turn with the map as it stood, and only once the game is over', async () => {
      const mailer = new LogMailer();
      const id = await createTestGame(db, alice, { playerCount: 2, turnMinutes: 60, turnCap: 5 });
      await joinGame(db, id, bob);
      await expect(getHistory(db, id, alice)).rejects.toMatchObject({ statusCode: 409 });

      let view = await getView(db, id, alice);
      for (let turn = 0; turn < 40 && view.status === 'active'; turn++) {
        view = await resolveNow(testDeps(db, mailer), id, alice);
      }
      expect(view.status).toBe('finished');

      const { frames } = await getHistory(db, id, alice);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames.map((f) => f.turn)).toEqual(frames.map((_, i) => i + 1));
      for (const frame of frames) {
        expect(frame.report.turn).toBe(frame.turn);
        expect(frame.owner).toHaveLength(view.map.territories.length);
        expect(frame.collapsed).toHaveLength(view.map.territories.length);
      }
      // The last frame is how the game ended.
      expect(frames[frames.length - 1]?.owner).toEqual(view.state?.owner);
      expect(frames[frames.length - 1]?.report.result).not.toBeNull();
    });
  });
});
