import { randomUUID } from 'node:crypto';

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  MAX_PLAYERS,
  MAX_TURN_CAP,
  MIN_PLAYERS,
  DEFAULT_MAP_ID,
  MAX_START_CHOICES,
  MIN_TURN_CAP,
  assignStarts,
  catastrophesFor,
  createInitialState,
  decideTiersList,
  draftOrder,
  generateMap,
  inContest,
  makeTiersList,
  normalizeOrders,
  normalizeTiersList,
  presetById,
  presetRules,
  realMap,
  realMapInfo,
  scenariosFor,
  redact,
  substream,
  tiersWarnings,
  topicForTurn,
} from '@www/engine';
import type { GameResult, OrderSet, TurnReport, WorldEvent } from '@www/engine';

import type {
  CreateGameRequest,
  GameSummaryView,
  GameView,
  SeatView,
  SubmitOrdersRequest,
  SubmitOrdersResponse,
  GameHistoryView,
  LobbyVoteRequest,
  PickStartRequest,
  UpdateConfigRequest,
} from './api-types.js';
import type { NotifyDeps } from './notify.js';
import { resolveGameTurn } from './resolve.js';
import {
  effectiveRules,
  games,
  humanSlots,
  isWarDoc,
  liveHumanSlots,
  ordersCol,
  orderDocId,
  parseMap,
  parseState,
  reportsCol,
  serializeMap,
  serializeState,
  usersCol,
  type GameDoc,
  type OrderDoc,
  type WarGameDoc,
} from './store.js';

export interface AuthedUser {
  uid: string;
  name: string;
  email: string | null;
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const MIN_TURN_MINUTES = 5;
const MAX_TURN_MINUTES = 10_080; // one week
const LOBBY_START_PLAYERS = 4;

export async function createGame(
  db: Firestore,
  user: AuthedUser,
  req: CreateGameRequest,
): Promise<string> {
  // Cloud Run updates before Firebase Hosting, and an open tab keeps its old
  // bundle until someone reloads, so the API must still accept the pre-preset
  // payload: a `contest` and no presetId. Absent means legacy, and legacy maps
  // onto the preset of the same name; an id that was actually asked for and is
  // not a preset stays a 400.
  const requested = typeof req.presetId === 'string' ? req.presetId : (req.contest ?? 'pact');
  const preset = presetById(requested);
  if (preset === null) throw new HttpError(400, 'unknown preset');
  const playerCount = LOBBY_START_PLAYERS;

  // The map ships to clients (and embeds its own seed), so it must not share
  // the combat seed — that one stays server-side and decides battle rolls.
  const seed = randomUUID();
  // New games are played on a real map; the host can change which in the lobby.
  const map = realMap(DEFAULT_MAP_ID, playerCount, randomUUID());
  const seats: GameDoc['seats'] = Array.from({ length: playerCount }, () => null);
  seats[0] = { uid: user.uid, name: user.name, email: user.email, isBot: false };

  const doc: GameDoc = {
    status: 'lobby',
    createdBy: user.uid,
    createdAt: Timestamp.now(),
    playerCount,
    seats,
    turn: 1,
    deadlineAt: null,
    turnMinutes: preset.defaultTurnMinutes,
    remindedTurn: 0,
    seed,
    presetId: preset.id,
    rules: presetRules(preset, playerCount, preset.defaultTurnCap),
    stateJson: null,
    mapJson: serializeMap(map),
    mapId: DEFAULT_MAP_ID,
  };

  const ref = games(db).doc();
  await ref.set(doc);
  await usersCol(db)
    .doc(user.uid)
    .set(
      { name: user.name, email: user.email, gameIds: FieldValue.arrayUnion(ref.id) },
      { merge: true },
    );
  return ref.id;
}

async function loadGame(db: Firestore, gameId: string): Promise<GameDoc> {
  const snap = await games(db).doc(gameId).get();
  if (!snap.exists) throw new HttpError(404, 'game not found');
  return snap.data() as GameDoc;
}

/**
 * The war game's half of every endpoint that predates the party. A party
 * reaching one of these is a routing mistake, not a user error, but it answers
 * as a 409 rather than a 500 because a stale web bundle can genuinely send one.
 */
export function asWarDoc(doc: GameDoc, what = 'that'): WarGameDoc {
  // Positive, not `!isPartyDoc`. With three kinds, "not a party" stopped
  // meaning "a war game", and this guard is the one place that mistake would
  // surface as a 500 on a missing map rather than a 409.
  if (!isWarDoc(doc)) throw new HttpError(409, `a ${otherGame(doc)} has no ${what}`);
  return doc;
}

const otherGame = (doc: GameDoc): string => (doc.kind === 'party' ? 'dinner party' : 'card game');

function slotOf(doc: GameDoc, uid: string): number | null {
  const slot = doc.seats.findIndex((s) => s !== null && s.uid === uid);
  return slot === -1 ? null : slot;
}

const seatViews = (doc: GameDoc): SeatView[] =>
  doc.seats.map((seat, slot) => ({
    slot,
    name: seat?.name ?? `Seat ${slot + 1}`,
    isBot: seat?.isBot ?? false,
    taken: seat !== null,
  }));

export async function readReport(
  db: Firestore,
  gameId: string,
  turn: number,
): Promise<TurnReport | null> {
  if (turn < 1) return null;
  const snap = await reportsCol(db, gameId).doc(String(turn)).get();
  if (!snap.exists) return null;
  return JSON.parse(snap.get('reportJson') as string) as TurnReport;
}

export async function getView(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
  doc?: WarGameDoc,
): Promise<GameView> {
  const game = doc ?? asWarDoc(await loadGame(db, gameId), 'map');
  const mySlot = slotOf(game, user.uid);
  const state = parseState(game);

  const humans = humanSlots(game.seats);
  const orderRefs = humans.map((slot) => ordersCol(db, gameId).doc(orderDocId(game.turn, slot)));
  const orderSnaps = orderRefs.length > 0 ? await db.getAll(...orderRefs) : [];
  const lockedSlots: number[] = [];
  let myOrders: OrderSet | null = null;
  let myLocked = false;
  orderSnaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const order = snap.data() as OrderDoc;
    const slot = humans[i];
    if (order.locked) lockedSlots.push(slot);
    if (slot === mySlot) {
      myOrders = JSON.parse(order.ordersJson) as OrderSet;
      myLocked = order.locked;
    }
  });

  const latestReport = await readReport(db, gameId, game.turn - 1);
  const result: GameResult | null = latestReport?.result ?? null;

  const contest = game.rules.contest ?? 'pact';
  const rules = effectiveRules(game);
  const preset = presetById(game.presetId ?? contest);
  let tiersTopic: string | null = null;
  let lobbyListSlots: number[] = [];
  if (contest === 'tiers') {
    tiersTopic = topicForTurn(game.seed, game.status === 'lobby' ? 0 : game.turn).title;
    if (game.status === 'lobby') {
      if (humans.length > 0) {
        const snaps = await db.getAll(
          ...humans.map((slot) => ordersCol(db, gameId).doc(orderDocId(0, slot))),
        );
        lobbyListSlots = humans.filter((_, i) => snaps[i].exists);
      }
    }
  }

  return {
    kind: 'war',
    id: gameId,
    status: game.status,
    playerCount: game.playerCount,
    seats: seatViews(game),
    turn: game.turn,
    deadlineAt: game.deadlineAt?.toDate().toISOString() ?? null,
    turnMinutes: game.turnMinutes,
    contest,
    turnCap: rules.turnCap,
    rules,
    presetId: game.presetId ?? null,
    presetName: preset?.name ?? (contest === 'tiers' ? 'Mind Readers' : 'Alliances'),
    tiersTopic,
    lobbyListSlots,
    map: parseMap(game),
    mapId: game.mapId ?? null,
    picks: game.status === 'lobby' && game.mapId !== undefined ? picksBySlot(game) : [],
    myChoices:
      game.status === 'lobby' && game.mapId !== undefined && mySlot !== null
        ? (choicesBySlot(game)[mySlot] ?? [])
        : [],
    draftOrder:
      game.status === 'lobby' && game.mapId !== undefined ? draftOrder(parseMap(game)) : [],
    votes:
      game.status === 'lobby' && game.mapId !== undefined
        ? game.seats.map((_, slot) => game.votes?.[String(slot)] ?? {})
        : [],
    state: state === null ? null : redact(state, mySlot),
    mySlot,
    myOrders,
    myLocked,
    lockedSlots,
    latestReport,
    result,
  };
}

const BOT_NAMES = [
  'General Ash',
  'Marshal Brook',
  'Warlord Cole',
  'Admiral Dune',
  'Commander Elm',
  'Strategos Fen',
  'Khan Gale',
  'Consul Hale',
  'Regent Iris',
  'Praetor Jet',
  'Overlord Kite',
  'Chancellor Lark',
];

/** Lobby ("turn 0") lists per slot, read inside a transaction before any writes. */
async function readLobbyLists(
  tx: FirebaseFirestore.Transaction,
  db: Firestore,
  gameId: string,
  game: WarGameDoc,
): Promise<(string[] | null)[]> {
  const lists: (string[] | null)[] = new Array(game.playerCount).fill(null);
  if ((game.rules.contest ?? 'pact') !== 'tiers') return lists;
  const humans = humanSlots(game.seats);
  if (humans.length === 0) return lists;
  const snaps = await tx.getAll(
    ...humans.map((slot) => ordersCol(db, gameId).doc(orderDocId(0, slot))),
  );
  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const set = JSON.parse((snap.data() as OrderDoc).ordersJson) as OrderSet;
    lists[humans[i]] = set.tiers?.list ?? null;
  });
  return lists;
}

/** Where each seat would like to start, by slot, best first; empty where a seat has not said. */
function choicesBySlot(game: WarGameDoc): number[][] {
  return Array.from({ length: game.playerCount }, (_, slot) => {
    const wish = game.picks?.[String(slot)];
    return wish === undefined ? [] : typeof wish === 'number' ? [wish] : wish;
  });
}

/** Each seat's first choice, by slot; null where a seat has not chosen. */
function picksBySlot(game: WarGameDoc): (number | null)[] {
  return choicesBySlot(game).map((wish) => wish[0] ?? null);
}

/**
 * Whether a full table may begin on its own. `force` is the host saying "start now", which
 * does not wait for anyone to pick a start.
 */
function canActivate(
  game: WarGameDoc,
  lobbyLists: readonly (string[] | null)[],
  force = false,
): boolean {
  if (!game.seats.every((seat) => seat !== null)) return false;
  // On a real map players pick where they start. Once anyone has, a full table waits for the
  // rest, so the last to sit down is not placed by the game while they are still looking.
  // A table where nobody picks starts as it always did, each seat placed apart.
  if (!force && game.mapId !== undefined) {
    const picks = picksBySlot(game);
    const humans = humanSlots(game.seats);
    if (picks.some((p) => p !== null) && !humans.every((slot) => picks[slot] !== null)) {
      return false;
    }
  }
  if ((game.rules.contest ?? 'pact') !== 'tiers') return true;
  // A seat is not ready until its first list is in.
  return humanSlots(game.seats).every((slot) => normalizeTiersList(lobbyLists[slot]) !== null);
}

/** Mutates `doc` in place: the game begins now. */
function activate(doc: WarGameDoc, now: Timestamp, lobbyLists: readonly (string[] | null)[]): void {
  doc.status = 'active';
  let map = parseMap(doc);
  if (doc.mapId !== undefined) {
    // The picks become the map's starts, with everyone who did not pick placed apart from
    // them. Seeded by the map's own seed, which is already public; the combat seed stays put.
    map = assignStarts(map, choicesBySlot(doc), map.seed);
    doc.mapJson = serializeMap(map);
    delete doc.picks;
  }
  const state = createInitialState(map, effectiveRules(doc));
  if ((doc.rules.contest ?? 'pact') === 'tiers') {
    for (let slot = 0; slot < doc.playerCount; slot++) {
      const raw = doc.seats[slot]?.isBot
        ? decideTiersList(topicForTurn(doc.seed, 0), substream(doc.seed, 'tiers-bot-list', slot))
        : lobbyLists[slot];
      state.tiersLists[slot] = makeTiersList(raw, doc.seed, 0, slot);
    }
  }
  doc.stateJson = serializeState(state);
  doc.deadlineAt = Timestamp.fromMillis(now.toMillis() + doc.turnMinutes * 60_000);
}

export async function deleteGame(db: Firestore, gameId: string, user: AuthedUser): Promise<void> {
  const game = await loadGame(db, gameId);
  if (game.createdBy !== user.uid) throw new HttpError(403, 'only the creator can delete');

  // Take the game out of every seated human's list first, so a concurrent
  // listGames cannot surface a half-deleted id.
  const uids = new Set(game.seats.flatMap((s) => (s !== null && s.uid !== null ? [s.uid] : [])));
  await Promise.all(
    [...uids].map((uid) =>
      usersCol(db)
        .doc(uid)
        .set({ gameIds: FieldValue.arrayRemove(gameId) }, { merge: true }),
    ),
  );
  // Removes the orders and reports subcollections along with the doc.
  await db.recursiveDelete(games(db).doc(gameId));
}

export async function joinGame(db: Firestore, gameId: string, user: AuthedUser): Promise<GameView> {
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'seat to claim this way');
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');
    if (slotOf(game, user.uid) !== null) throw new HttpError(409, 'already seated');
    const lobbyLists = await readLobbyLists(tx, db, gameId, game);
    const slot = game.seats.findIndex((s) => s === null);
    if (slot === -1) throw new HttpError(409, 'game is full');
    game.seats[slot] = { uid: user.uid, name: user.name, email: user.email, isBot: false };
    if (canActivate(game, lobbyLists)) activate(game, Timestamp.now(), lobbyLists);
    tx.set(games(db).doc(gameId), game);
    tx.set(
      usersCol(db).doc(user.uid),
      { name: user.name, email: user.email, gameIds: FieldValue.arrayUnion(gameId) },
      { merge: true },
    );
    return game;
  });
  return getView(db, gameId, user, doc);
}

export async function startGame(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
): Promise<GameView> {
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'start — a party is dealt, then rung in');
    if (game.createdBy !== user.uid) throw new HttpError(403, 'only the creator can start');
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');
    const lobbyLists = await readLobbyLists(tx, db, gameId, game);
    game.seats = game.seats.map(
      (seat, slot) =>
        seat ?? { uid: null, name: BOT_NAMES[slot % BOT_NAMES.length], email: null, isBot: true },
    );
    if (!canActivate(game, lobbyLists, true)) {
      throw new HttpError(409, 'waiting for tier lists from seated players');
    }
    activate(game, Timestamp.now(), lobbyLists);
    tx.set(games(db).doc(gameId), game);
    return game;
  });
  return getView(db, gameId, user, doc);
}

/**
 * Creator-only lobby tuning. The preset is the game's identity and immutable;
 * everything else — table size, clock, length — is negotiable until start.
 */
export async function updateConfig(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
  req: UpdateConfigRequest,
): Promise<GameView> {
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'table size or turn length');
    if (game.createdBy !== user.uid) throw new HttpError(403, 'only the creator can configure');
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');

    // A real map seats only so many. Changing the map resizes the table to fit unless the
    // host said a size; a size the map cannot seat is refused, not rounded.
    const mapId = req.mapId ?? game.mapId;
    const mapInfo = mapId === undefined ? null : realMapInfo(mapId);
    if (mapId !== undefined && mapInfo === null) throw new HttpError(400, 'unknown map');
    const playerCount =
      req.playerCount ??
      (mapInfo === null
        ? game.playerCount
        : Math.min(mapInfo.maxPlayers, Math.max(mapInfo.minPlayers, game.playerCount)));
    if (
      mapInfo !== null &&
      Number.isInteger(playerCount) &&
      playerCount >= MIN_PLAYERS &&
      playerCount <= MAX_PLAYERS &&
      (playerCount < mapInfo.minPlayers || playerCount > mapInfo.maxPlayers)
    ) {
      throw new HttpError(
        400,
        `${mapInfo.name} takes ${mapInfo.minPlayers} to ${mapInfo.maxPlayers} players`,
      );
    }
    // A historical start belongs to its map: moving to another map goes back to a free draft
    // unless the host names one for the new map in the same breath.
    const scenarioId =
      req.scenario !== undefined
        ? req.scenario
        : mapId === game.mapId
          ? (game.scenarioId ?? null)
          : null;
    if (scenarioId !== null) {
      const scenario =
        mapId === undefined ? undefined : scenariosFor(mapId).find((s) => s.id === scenarioId);
      if (scenario === undefined) throw new HttpError(400, 'unknown scenario');
      if (playerCount > scenario.powers) {
        throw new HttpError(400, `${scenario.name} has ${scenario.powers} powers, one to a player`);
      }
    }
    // So does a chosen catastrophe: another map draws its own.
    const catastropheId =
      req.catastrophe !== undefined
        ? req.catastrophe
        : mapId === game.mapId
          ? (game.catastropheId ?? null)
          : null;
    if (
      catastropheId !== null &&
      (mapId === undefined || !catastrophesFor(mapId).some((c) => c.id === catastropheId))
    ) {
      throw new HttpError(400, 'unknown catastrophe');
    }
    // Which game this is. Classic preset ids equal the contest kinds, so a legacy lobby
    // without a presetId still resolves to the preset matching its contest. A new mode
    // brings its own pace unless the host names one in the same breath; the seats, the map
    // and the picks are untouched, since every mode is played on the same board.
    const currentPresetId = game.presetId ?? game.rules.contest ?? 'pact';
    const presetId = typeof req.presetId === 'string' ? req.presetId : currentPresetId;
    const preset = presetById(presetId);
    if (preset === null) {
      if (presetId !== currentPresetId) throw new HttpError(400, 'unknown preset');
      throw new HttpError(500, 'game has no recognisable preset');
    }
    const modeChanged = presetId !== currentPresetId;
    const turnMinutes =
      req.turnMinutes ?? (modeChanged ? preset.defaultTurnMinutes : game.turnMinutes);
    const turnCap =
      req.turnCap ?? (modeChanged ? preset.defaultTurnCap : effectiveRules(game).turnCap);
    if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
      throw new HttpError(
        400,
        `playerCount must be an integer in [${MIN_PLAYERS}, ${MAX_PLAYERS}]`,
      );
    }
    if (
      !Number.isInteger(turnMinutes) ||
      turnMinutes < MIN_TURN_MINUTES ||
      turnMinutes > MAX_TURN_MINUTES
    ) {
      throw new HttpError(
        400,
        `turnMinutes must be an integer in [${MIN_TURN_MINUTES}, ${MAX_TURN_MINUTES}]`,
      );
    }
    if (!Number.isInteger(turnCap) || turnCap < MIN_TURN_CAP || turnCap > MAX_TURN_CAP) {
      throw new HttpError(400, `turnCap must be an integer in [${MIN_TURN_CAP}, ${MAX_TURN_CAP}]`);
    }

    if (
      playerCount !== game.playerCount ||
      mapId !== game.mapId ||
      scenarioId !== (game.scenarioId ?? null) ||
      catastropheId !== (game.catastropheId ?? null)
    ) {
      if (game.seats.slice(playerCount).some((seat) => seat !== null)) {
        throw new HttpError(409, 'players are already seated beyond that count');
      }
      // A lobby made before real maps keeps its made-up world until the host picks a map.
      game.mapJson = serializeMap(
        mapId === undefined
          ? generateMap(randomUUID(), playerCount)
          : realMap(mapId, playerCount, randomUUID(), scenarioId, catastropheId),
      );
      // Votes for a catastrophe or a start were about the old map.
      if (mapId !== game.mapId && game.votes !== undefined) {
        game.votes = Object.fromEntries(
          Object.entries(game.votes).map(([slot, vote]) => [
            slot,
            {
              ...(vote.mode === undefined ? {} : { mode: vote.mode }),
              ...(vote.map === undefined ? {} : { map: vote.map }),
            },
          ]),
        );
      }
      if (mapId !== undefined) game.mapId = mapId;
      if (catastropheId === null) delete game.catastropheId;
      else game.catastropheId = catastropheId;
      if (scenarioId === null) delete game.scenarioId;
      else game.scenarioId = scenarioId;
      // Picks were for the old map or the old table.
      delete game.picks;
      game.seats = Array.from({ length: playerCount }, (_, slot) => game.seats[slot] ?? null);
      game.playerCount = playerCount;
    }
    game.turnMinutes = turnMinutes;
    if (modeChanged) game.presetId = preset.id;
    game.rules = presetRules(preset, playerCount, turnCap);

    tx.set(games(db).doc(gameId), game);
    return game;
  });
  return getView(db, gameId, user, doc);
}

/**
 * Every turn of a finished game, for the replay. Only once it is over: until then the map is
 * each player's own view of it, and some turns are fought in fog.
 */
export async function getHistory(
  db: Firestore,
  gameId: string,
  _user: AuthedUser,
): Promise<GameHistoryView> {
  const game = asWarDoc(await loadGame(db, gameId), 'history');
  if (game.status !== 'finished') {
    throw new HttpError(409, 'the replay is ready when the game is over');
  }
  const snap = await reportsCol(db, gameId).get();
  const frames = snap.docs
    .map((doc) => {
      const data = doc.data() as {
        reportJson: string;
        owner?: (number | null)[];
        collapsed?: boolean[];
      };
      const report = JSON.parse(data.reportJson) as TurnReport;
      return {
        turn: report.turn,
        report,
        owner: data.owner ?? null,
        collapsed: data.collapsed ?? null,
      };
    })
    .sort((a, b) => a.turn - b.turn);
  return { frames };
}

/**
 * A seated player says what they would like the host to choose: the map, its catastrophe, how
 * it starts. Nothing changes but the tally everyone sees; the host still decides.
 */
export async function voteLobby(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
  req: LobbyVoteRequest,
): Promise<GameView> {
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'lobby to vote in');
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');
    const mapId = game.mapId;
    if (mapId === undefined) throw new HttpError(409, 'this lobby has nothing to vote on');
    const slot = slotOf(game, user.uid);
    if (slot === null) throw new HttpError(403, 'not seated in this game');

    const known = {
      mode: (id: string) => presetById(id) !== null,
      map: (id: string) => realMapInfo(id) !== null,
      catastrophe: (id: string) => catastrophesFor(mapId).some((c) => c.id === id),
      start: (id: string) => id === 'free' || scenariosFor(mapId).some((s) => s.id === id),
    };
    const vote = { ...(game.votes?.[String(slot)] ?? {}) };
    for (const key of ['mode', 'map', 'catastrophe', 'start'] as const) {
      const wanted = req?.[key];
      if (wanted === undefined) continue;
      if (wanted === null) delete vote[key];
      else if (typeof wanted === 'string' && known[key](wanted)) vote[key] = wanted;
      else throw new HttpError(400, `unknown ${key}`);
    }
    game.votes = { ...(game.votes ?? {}), [String(slot)]: vote };
    tx.set(games(db).doc(gameId), game);
    return game;
  });
  return getView(db, gameId, user, doc);
}

/**
 * A seated player says where they would like to start on a real map: up to three places,
 * best first, or nothing to take it back. Nothing is refused for being wanted by someone
 * else: clashes are settled when the game starts, in the draft order, so being quick to the
 * lobby earns nothing. If that was the last list a full table was waiting for, the game begins.
 */
export async function pickStart(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
  req: PickStartRequest,
): Promise<GameView> {
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'start to pick');
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');
    if (game.mapId === undefined) throw new HttpError(409, 'this map places everyone itself');
    const slot = slotOf(game, user.uid);
    if (slot === null) throw new HttpError(403, 'not seated in this game');

    const wanted = Array.isArray(req?.territories)
      ? req.territories
      : req?.territory === null || req?.territory === undefined
        ? []
        : [req.territory];
    const lobbyMap = parseMap(game);
    const places = lobbyMap.territories.length;
    // In a historical start the only places to ask for are where its powers start.
    const powers = lobbyMap.scenario?.powers.map((power) => power.territory);
    if (
      wanted.length > MAX_START_CHOICES ||
      new Set(wanted).size !== wanted.length ||
      wanted.some((t) => !Number.isInteger(t) || t < 0 || t >= places) ||
      (powers !== undefined && wanted.some((t) => !powers.includes(t)))
    ) {
      throw new HttpError(400, `name up to ${MAX_START_CHOICES} different places on the map`);
    }
    const picks = { ...(game.picks ?? {}) };
    if (wanted.length === 0) delete picks[String(slot)];
    else picks[String(slot)] = wanted;
    game.picks = picks;

    const lobbyLists = await readLobbyLists(tx, db, gameId, game);
    if (canActivate(game, lobbyLists)) activate(game, Timestamp.now(), lobbyLists);
    tx.set(games(db).doc(gameId), game);
    return game;
  });
  return getView(db, gameId, user, doc);
}

/**
 * Creator ends the current turn on demand — the deadline and the all-locked
 * shortcut are not the only ways forward. Unlocked players fight with whatever
 * draft they last autosaved, exactly as if the deadline had passed.
 */
export async function resolveNow(
  deps: NotifyDeps,
  gameId: string,
  user: AuthedUser,
): Promise<GameView> {
  const { db } = deps;
  const game = await loadGame(db, gameId);
  if (game.createdBy !== user.uid) throw new HttpError(403, 'only the creator can end the turn');
  if (game.status !== 'active') throw new HttpError(409, 'game is not active');
  await resolveGameTurn(deps, gameId, game.turn);
  return getView(db, gameId, user);
}

export async function submitLobbyList(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
  listRaw: unknown,
): Promise<GameView> {
  const list = normalizeTiersList(listRaw);
  if (list === null) {
    throw new HttpError(400, 'list must be six distinct, non-empty entries');
  }
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(snap.data() as GameDoc, 'tier lists');
    if ((game.rules.contest ?? 'pact') !== 'tiers') {
      throw new HttpError(409, 'this game has no tier lists');
    }
    if (game.status !== 'lobby') throw new HttpError(409, 'game already started');
    const mySlot = slotOf(game, user.uid);
    if (mySlot === null) throw new HttpError(403, 'not seated in this game');

    const lobbyLists = await readLobbyLists(tx, db, gameId, game);
    lobbyLists[mySlot] = list;

    tx.set(ordersCol(db, gameId).doc(orderDocId(0, mySlot)), {
      ordersJson: JSON.stringify({
        slot: mySlot,
        pledge: null,
        deploys: [],
        units: [],
        tiers: { list, guesses: [] },
      } satisfies OrderSet),
      locked: true,
      updatedAt: Timestamp.now(),
    } satisfies OrderDoc);

    if (canActivate(game, lobbyLists)) {
      activate(game, Timestamp.now(), lobbyLists);
      tx.set(games(db).doc(gameId), game);
    }
    return game;
  });
  return getView(db, gameId, user, doc);
}

export async function submitOrders(
  deps: NotifyDeps,
  gameId: string,
  user: AuthedUser,
  req: SubmitOrdersRequest,
): Promise<SubmitOrdersResponse> {
  const { db } = deps;
  const { turn, allLocked, warnings } = await db.runTransaction(async (tx) => {
    const snap = await tx.get(games(db).doc(gameId));
    if (!snap.exists) throw new HttpError(404, 'game not found');
    const game = asWarDoc(
      snap.data() as GameDoc,
      'orders — a party is played by acting, not by submitting',
    );
    if (game.status !== 'active') throw new HttpError(409, 'game is not active');
    const mySlot = slotOf(game, user.uid);
    if (mySlot === null) throw new HttpError(403, 'not seated in this game');
    const state = parseState(game);
    // Co-op keeps the landless in the contest: they have no armies to order,
    // but their tier list and their reads still pay the coalition pool, so the
    // route that carries both must stay open to them. normalizeOrders drops
    // every territory order they could send, because they own nothing.
    if (state === null || !inContest(state, mySlot, effectiveRules(game))) {
      throw new HttpError(403, 'player is not active in this game');
    }

    const orders: OrderSet = { ...req.orders, slot: mySlot };
    const events: WorldEvent[] = [];
    normalizeOrders(state, parseMap(game), mySlot, orders, events);
    const rejections = events.flatMap((e) => (e.kind === 'order_rejected' ? [e.reason] : []));
    if ((game.rules.contest ?? 'pact') === 'tiers' && req.locked) {
      // Only on lock-in: warning about a half-typed list on every autosave is noise.
      rejections.push(...tiersWarnings(state, mySlot, orders.tiers ?? null));
    }

    const otherHumans = liveHumanSlots(game.seats, state, effectiveRules(game)).filter(
      (slot) => slot !== mySlot,
    );
    const lockSnaps =
      otherHumans.length > 0
        ? await tx.getAll(
            ...otherHumans.map((slot) => ordersCol(db, gameId).doc(orderDocId(game.turn, slot))),
          )
        : [];
    const othersLocked = lockSnaps.every((s) => s.exists && (s.data() as OrderDoc).locked);

    tx.set(ordersCol(db, gameId).doc(orderDocId(game.turn, mySlot)), {
      ordersJson: JSON.stringify(orders),
      locked: req.locked,
      updatedAt: Timestamp.now(),
    } satisfies OrderDoc);

    return { turn: game.turn, allLocked: req.locked && othersLocked, warnings: rejections };
  });

  let resolved = false;
  if (allLocked) {
    resolved = (await resolveGameTurn(deps, gameId, turn)).resolved;
  }
  return { warnings, resolved, view: await getView(db, gameId, user) };
}

export async function listGames(db: Firestore, user: AuthedUser): Promise<GameSummaryView[]> {
  const userSnap = await usersCol(db).doc(user.uid).get();
  const gameIds = (userSnap.get('gameIds') as string[] | undefined) ?? [];
  if (gameIds.length === 0) return [];

  const snaps = await db.getAll(...gameIds.map((id) => games(db).doc(id)));
  const rows = snaps.flatMap((snap) => {
    if (!snap.exists) return [];
    const doc = snap.data() as GameDoc;
    return [{ id: snap.id, doc, mySlot: slotOf(doc, user.uid) }];
  });

  const seated = rows.filter((r) => r.mySlot !== null);
  const orderSnaps =
    seated.length > 0
      ? await db.getAll(
          ...seated.map((r) => ordersCol(db, r.id).doc(orderDocId(r.doc.turn, r.mySlot ?? 0))),
        )
      : [];
  const lockedByGame = new Map(
    seated.map((r, i) => [r.id, orderSnaps[i].exists && (orderSnaps[i].data() as OrderDoc).locked]),
  );

  return rows.map(({ id, doc, mySlot }) => ({
    id,
    kind:
      doc.kind === 'party'
        ? ('party' as const)
        : doc.kind === 'cards'
          ? ('cards' as const)
          : ('war' as const),
    status: doc.status,
    playerCount: doc.playerCount,
    seatsFilled: doc.seats.filter((s) => s !== null).length,
    turn: doc.turn,
    deadlineAt: doc.deadlineAt?.toDate().toISOString() ?? null,
    mySlot,
    myLocked: lockedByGame.get(id) ?? false,
    presetId: isWarDoc(doc) ? (doc.presetId ?? null) : null,
    createdAt: doc.createdAt.toDate().toISOString(),
  }));
}
