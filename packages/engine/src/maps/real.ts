/**
 * Real maps: the United States by state, Europe by country, Tennessee by county.
 *
 * The made-up worlds in mapgen/ are fair by construction: every seat's wedge is a rotation of
 * every other's. A real map cannot be. Texas is not Rhode Island, and no amount of care makes
 * Maine as central as Missouri. So fairness moves from the map to the players: in the lobby
 * everyone picks where they start, knowing the map, and whoever is left over (a bot, a late
 * seat) is placed as far from the others as the map allows. That was the owner's choice on
 * 2026-12-02, over compensating weak starts with armies, and over leaving it to luck.
 *
 * The shapes come from public-domain boundary data, cut down and written into ./data by
 * scripts/realmaps.mjs. Everything a game needs beyond the shapes is worked out here,
 * from the graph alone, by the same rules the made-up maps use: region bonuses from size and
 * exposure, and garrisons from how well connected a place is. What takes the land is not a
 * nameless storm but a real catastrophe, spreading from where it really began.
 *
 * Like every map, the result is frozen into the game record when the game is made, and that
 * snapshot is what a game plays on. Changing the data later never changes a game in flight.
 */

import { bfsDistances, buildAdjacency } from '../graph.js';
import { substream } from '../rng.js';
import type {
  GeneratedMap,
  MapEdge,
  Region,
  StartingPosition,
  Territory,
  TerritoryId,
} from '../types.js';
import europeJson from './atlas/europe.js';
import tennesseeJson from './atlas/tennessee.js';
import usJson from './atlas/us.js';

/** One map as scripts/realmaps.mjs writes it: short keys, flat coordinate lists. */
interface RealMapData {
  id: string;
  name: string;
  players: [number, number];
  radius: number;
  box: [number, number, number, number];
  regions: string[];
  territories: { n: string; r: number; c: [number, number]; p: number[]; m?: number[][] }[];
  /** [a, b, 1 for a sea lane or 0 for a shared border] */
  edges: [number, number, number][];
}

export interface RealMapInfo {
  id: string;
  name: string;
  minPlayers: number;
  maxPlayers: number;
  territories: number;
}

const SOURCES: readonly string[] = [usJson, europeJson, tennesseeJson];
const parsed = new Map<string, RealMapData>();
function dataFor(mapId: string): RealMapData | null {
  if (parsed.size === 0) {
    for (const json of SOURCES) {
      const data = JSON.parse(json) as RealMapData;
      parsed.set(data.id, data);
    }
  }
  return parsed.get(mapId) ?? null;
}

/** The map a new game starts on, until the host picks another. */
export const DEFAULT_MAP_ID = 'us';

/** Every real map, in the order the lobby offers them. */
export const REAL_MAPS: readonly RealMapInfo[] = ['us', 'europe', 'tennessee'].map((id) => {
  const data = dataFor(id) as RealMapData;
  return {
    id,
    name: data.name,
    minPlayers: data.players[0],
    maxPlayers: data.players[1],
    territories: data.territories.length,
  };
});

export const realMapInfo = (mapId: string): RealMapInfo | null =>
  REAL_MAPS.find((m) => m.id === mapId) ?? null;

/** The most waves a storm comes in, as on the made-up maps. */
const MAX_WAVES = 6;
/** A capital starts with this many of its neighbours. */
const START_EXTRAS = 2;
/** How many places a player may name, best first. */
export const MAX_START_CHOICES = 3;

/** A seat's wishes for its start: one place, a ranked list, or nothing. */
export type StartWish = TerritoryId | readonly TerritoryId[] | null | undefined;

/**
 * The order seats are served in when their wishes collide: drawn from the map's seed, so it
 * is settled before anyone picks and the lobby can show it. Being quick to the lobby earns
 * nothing; being early in this order does.
 */
export function draftOrder(map: GeneratedMap): number[] {
  return substream(map.seed, 'draft-order').shuffle(
    Array.from({ length: map.playerCount }, (_, slot) => slot),
  );
}

const pairs = (flat: readonly number[]): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i] as number, flat[i + 1] as number]);
  return out;
};

/**
 * Compact, defensible regions are worth more than sprawling ones with long exposed
 * frontiers. The same sum as mapgen's `regionBonus`, kept beside the maps it now also serves.
 */
function regionBonus(territoryIds: readonly number[], adjacency: readonly number[][]): number {
  const members = new Set(territoryIds);
  let externalBorders = 0;
  for (const id of territoryIds) {
    for (const neighbour of adjacency[id] ?? []) {
      if (!members.has(neighbour)) externalBorders++;
    }
  }
  const size = territoryIds.length;
  return Math.min(8, Math.max(2, Math.round(size + 1 - externalBorders / size)));
}

/** The middle of the map: the territory whose farthest neighbour is nearest. */
function graphCentre(adjacency: readonly number[][]): { centre: number; depth: number[] } {
  let centre = 0;
  let best = Infinity;
  let depth: number[] = [];
  for (let id = 0; id < adjacency.length; id++) {
    const dist = bfsDistances(adjacency, id);
    const farthest = Math.max(...dist);
    if (farthest < best) {
      best = farthest;
      centre = id;
      depth = dist;
    }
  }
  return { centre, depth };
}

/**
 * Historical starts. A host can swap the free draft for one of these: every seat is then one
 * of the moment's powers and starts where that power did, neighbours or not. Europe in 1914
 * is the real thing, seven great powers for a map that seats seven. The other two are looser:
 * the sections of the United States on the eve of its civil war, and Tennessee as its cities.
 * A scenario seats at most as many players as it has powers; the earliest listed are used first.
 */
const SCENARIOS: Record<
  string,
  { id: string; name: string; year: string; line: string; powers: [string, string][] }[]
> = {
  us: [
    {
      id: '1861',
      name: 'A House Divided',
      year: '1861',
      line: 'The sections of a country that had stopped agreeing with itself.',
      powers: [
        ['The Union', 'Pennsylvania'],
        ['The Confederacy', 'Georgia'],
        ['The Border States', 'Kentucky'],
        ['Texas', 'Texas'],
        ['California', 'California'],
        ['The Old Northwest', 'Illinois'],
        ['New England', 'Massachusetts'],
        ['The Territories', 'Colorado'],
      ],
    },
  ],
  europe: [
    {
      id: '1914',
      name: 'The Great Powers',
      year: '1914',
      line: 'Seven empires, a web of alliances, and one summer.',
      powers: [
        ['Britain', 'United Kingdom'],
        ['Germany', 'Germany'],
        ['France', 'France'],
        ['Russia', 'Russia'],
        ['Austria-Hungary', 'Austria'],
        ['Italy', 'Italy'],
        ['The Ottoman Empire', 'Turkey'],
      ],
    },
  ],
  tennessee: [
    {
      id: 'cities',
      name: 'A State of Cities',
      year: 'Today',
      line: 'Every player is one of Tennessee’s cities, and the county it sits in.',
      powers: [
        ['Memphis', 'Shelby'],
        ['Nashville', 'Davidson'],
        ['Knoxville', 'Knox'],
        ['Chattanooga', 'Hamilton'],
        ['Clarksville', 'Montgomery'],
        ['Jackson', 'Madison'],
        ['Johnson City', 'Washington'],
        ['Cookeville', 'Putnam'],
        ['Murfreesboro', 'Rutherford'],
        ['Kingsport', 'Sullivan'],
        ['Columbia', 'Maury'],
        ['Cleveland', 'Bradley'],
      ],
    },
  ],
};

export interface ScenarioInfo {
  id: string;
  name: string;
  year: string;
  line: string;
  /** How many seats it can take: one to a power. */
  powers: number;
}

/** The historical starts a map offers, for the lobby to choose from. */
export function scenariosFor(mapId: string): ScenarioInfo[] {
  return (SCENARIOS[mapId] ?? []).map(({ id, name, year, line, powers }) => ({
    id,
    name,
    year,
    line,
    powers: powers.length,
  }));
}

/**
 * How many seats each place sends, where it is more than one. The United States is the
 * Electoral College as apportioned after the 2020 census (the lower 48 hold 528 of the 538).
 * Europe and Tennessee are by population, about one seat to two million people in Europe and
 * one to seventy thousand in Tennessee, with every place sending at least one. The Europe and
 * Tennessee figures are round and from memory: right in their order, not to the last seat.
 */
const SEATS: Record<string, Record<string, number>> = {
  us: {
    California: 54,
    Texas: 40,
    Florida: 30,
    'New York': 28,
    Illinois: 19,
    Pennsylvania: 19,
    Ohio: 17,
    Georgia: 16,
    'North Carolina': 16,
    Michigan: 15,
    'New Jersey': 14,
    Virginia: 13,
    Washington: 12,
    Arizona: 11,
    Indiana: 11,
    Massachusetts: 11,
    Tennessee: 11,
    Colorado: 10,
    Maryland: 10,
    Minnesota: 10,
    Missouri: 10,
    Wisconsin: 10,
    Alabama: 9,
    'South Carolina': 9,
    Kentucky: 8,
    Louisiana: 8,
    Oregon: 8,
    Connecticut: 7,
    Oklahoma: 7,
    Arkansas: 6,
    Iowa: 6,
    Kansas: 6,
    Mississippi: 6,
    Nevada: 6,
    Utah: 6,
    Nebraska: 5,
    'New Mexico': 5,
    Idaho: 4,
    Maine: 4,
    Montana: 4,
    'New Hampshire': 4,
    'Rhode Island': 4,
    'West Virginia': 4,
    Delaware: 3,
    'North Dakota': 3,
    'South Dakota': 3,
    Vermont: 3,
    Wyoming: 3,
  },
  europe: {
    Russia: 55,
    Turkey: 43,
    Germany: 42,
    'United Kingdom': 34,
    France: 34,
    Italy: 30,
    Spain: 24,
    Ukraine: 19,
    Poland: 19,
    Romania: 10,
    Netherlands: 9,
    Belgium: 6,
    Czechia: 5,
    Greece: 5,
    Portugal: 5,
    Sweden: 5,
    Hungary: 5,
    Belarus: 5,
    Austria: 5,
    Switzerland: 4,
    Serbia: 3,
    Bulgaria: 3,
    Denmark: 3,
    Finland: 3,
    Slovakia: 3,
    Norway: 3,
    Ireland: 3,
    Croatia: 2,
    Bosnia: 2,
  },
  tennessee: {
    Shelby: 13,
    Davidson: 10,
    Knox: 7,
    Hamilton: 5,
    Rutherford: 5,
    Williamson: 4,
    Montgomery: 3,
    Sumner: 3,
    Wilson: 2,
    Sullivan: 2,
    Blount: 2,
    Washington: 2,
    Bradley: 2,
    Madison: 2,
    Sevier: 2,
    Maury: 2,
    Putnam: 2,
  },
};

/**
 * The cities on each map, by the territory they stand in. About a quarter of a map's places:
 * enough that every part of the map has one worth reaching for, few enough that they matter.
 */
const CITIES: Record<string, Record<string, string>> = {
  us: {
    'New York': 'New York',
    California: 'Los Angeles',
    Illinois: 'Chicago',
    Texas: 'Houston',
    Georgia: 'Atlanta',
    Tennessee: 'Nashville',
    Louisiana: 'New Orleans',
    Washington: 'Seattle',
    Colorado: 'Denver',
    Massachusetts: 'Boston',
    Maryland: 'Washington, D.C.',
    Florida: 'Miami',
  },
  europe: {
    France: 'Paris',
    'United Kingdom': 'London',
    Germany: 'Berlin',
    Italy: 'Rome',
    Spain: 'Madrid',
    Russia: 'Moscow',
    Turkey: 'Istanbul',
    Poland: 'Warsaw',
    Sweden: 'Stockholm',
    Austria: 'Vienna',
    Greece: 'Athens',
    Ukraine: 'Kyiv',
  },
  tennessee: {
    Shelby: 'Memphis',
    Davidson: 'Nashville',
    Knox: 'Knoxville',
    Hamilton: 'Chattanooga',
    Montgomery: 'Clarksville',
    Madison: 'Jackson',
    Rutherford: 'Murfreesboro',
    Washington: 'Johnson City',
    Sullivan: 'Kingsport',
    Putnam: 'Cookeville',
  },
};

/**
 * The rivers and mountain ranges that run along borders, by the two places they divide. An
 * attack across one arrives weaker (resolve.ts), so real geography makes real front lines:
 * the Mississippi is a moat, and Italy sits behind the Alps.
 *
 * Only borders the river or range really follows. A pair that turns out not to share a border
 * on the map stops the map being built, so a slip of memory here is caught, not played.
 */
const BARRIERS: Record<string, { river: [string, string][]; mountain: [string, string][] }> = {
  us: {
    river: [
      // The Mississippi
      ['Minnesota', 'Wisconsin'],
      ['Iowa', 'Wisconsin'],
      ['Iowa', 'Illinois'],
      ['Missouri', 'Illinois'],
      ['Missouri', 'Kentucky'],
      ['Missouri', 'Tennessee'],
      ['Arkansas', 'Tennessee'],
      ['Arkansas', 'Mississippi'],
      ['Louisiana', 'Mississippi'],
      // The Ohio
      ['Ohio', 'Kentucky'],
      ['Ohio', 'West Virginia'],
      ['Indiana', 'Kentucky'],
      ['Illinois', 'Kentucky'],
      // The Missouri, the Columbia, the Colorado
      ['Nebraska', 'Iowa'],
      ['Nebraska', 'Missouri'],
      ['Washington', 'Oregon'],
      ['Arizona', 'California'],
      ['Arizona', 'Nevada'],
    ],
    mountain: [
      // The Appalachians, the Bitterroots, the Sierra Nevada
      ['Virginia', 'West Virginia'],
      ['North Carolina', 'Tennessee'],
      ['Kentucky', 'Virginia'],
      ['Idaho', 'Montana'],
      ['California', 'Nevada'],
    ],
  },
  europe: {
    river: [
      // The Rhine, the Oder, the Danube
      ['France', 'Germany'],
      ['Germany', 'Poland'],
      ['Romania', 'Bulgaria'],
    ],
    mountain: [
      // The Pyrenees, the Alps, the Scandinavian mountains, the Tatras
      ['France', 'Spain'],
      ['France', 'Italy'],
      ['Switzerland', 'Italy'],
      ['Austria', 'Italy'],
      ['Norway', 'Sweden'],
      ['Poland', 'Slovakia'],
    ],
  },
  tennessee: {
    river: [
      // The Tennessee River, between West and Middle Tennessee
      ['Henry', 'Stewart'],
      ['Benton', 'Houston'],
      ['Benton', 'Humphreys'],
      ['Decatur', 'Perry'],
    ],
    mountain: [],
  },
};

/**
 * What can happen to each map. Every one is a real event, begins where it really began, and
 * is old enough to be history: nothing here is in living memory. The line says what happened
 * and no more; where a number or a date is given it is one the record agrees on.
 *
 * A game draws one when its map is made, so the lobby can show it before anyone picks a start.
 */
const CATASTROPHES: Record<
  string,
  { id: string; name: string; year: string; line: string; origins: string[] }[]
> = {
  us: [
    {
      id: 'dust-bowl',
      name: 'The Dust Bowl',
      year: '1935',
      line: 'The topsoil of the southern plains got up and blew east.',
      origins: ['Oklahoma', 'Kansas'],
    },
    {
      id: 'mississippi-1927',
      name: 'The Great Mississippi Flood',
      year: '1927',
      line: 'The river left its banks and did not go back for months.',
      origins: ['Arkansas', 'Mississippi', 'Louisiana'],
    },
    {
      id: 'san-francisco-1906',
      name: 'The San Francisco Earthquake',
      year: '1906',
      line: 'The city shook before dawn in April, and then it burned.',
      origins: ['California'],
    },
    {
      id: 'new-madrid',
      name: 'The New Madrid Earthquakes',
      year: '1811–12',
      line: 'Three great shocks in one winter; for a while the Mississippi ran backwards.',
      origins: ['Missouri'],
    },
    {
      id: 'galveston-1900',
      name: 'The Galveston Hurricane',
      year: '1900',
      line: 'It came off the Gulf in September and took the island city with it.',
      origins: ['Texas'],
    },
  ],
  europe: [
    {
      id: 'black-death',
      name: 'The Black Death',
      year: '1347',
      line: 'It came ashore in Sicily with the autumn ships and went north.',
      origins: ['Italy'],
    },
    {
      id: 'laki',
      name: 'The Laki Eruption',
      year: '1783',
      line: 'A fissure opened in Iceland and its haze lay over Europe all summer.',
      origins: ['Iceland'],
    },
    {
      id: 'lisbon-1755',
      name: 'The Lisbon Earthquake',
      year: '1755',
      line: 'On All Saints’ Day the ground shook, the sea came in, and the city burned.',
      origins: ['Portugal'],
    },
    {
      id: 'north-sea-1953',
      name: 'The North Sea Flood',
      year: '1953',
      line: 'A storm tide came over the dykes in the night.',
      origins: ['Netherlands'],
    },
  ],
  tennessee: [
    {
      id: 'new-madrid',
      name: 'The New Madrid Earthquakes',
      year: '1811–12',
      line: 'The ground dropped in the northwest corner and the river filled it: Reelfoot Lake.',
      origins: ['Lake', 'Obion'],
    },
    {
      id: 'yellow-fever-1878',
      name: 'The Yellow Fever',
      year: '1878',
      line: 'It came up the river to Memphis in August, and the city emptied.',
      origins: ['Shelby'],
    },
    {
      id: 'flood-1867',
      name: 'The Flood of 1867',
      year: '1867',
      line: 'The Tennessee rose in March and went through Chattanooga.',
      origins: ['Hamilton'],
    },
  ],
};

/**
 * A catastrophe spreads from where it began, a border at a time. Territories are banded by
 * how many steps they are from its origin; the nearest band goes first. The ground farthest
 * from it is never reached, and is always one piece, so the endgame has somewhere to happen.
 */
function spreadWaves(
  adjacency: readonly number[][],
  origins: readonly TerritoryId[],
): TerritoryId[][] {
  const count = adjacency.length;
  const dist = new Array<number>(count).fill(-1);
  const queue = [...origins];
  for (const id of origins) dist[id] = 0;
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head] as number;
    for (const next of adjacency[at] ?? []) {
      if (dist[next] === -1) {
        dist[next] = (dist[at] as number) + 1;
        queue.push(next);
      }
    }
  }
  const farthest = Math.max(...dist);

  // What it never reaches: the farthest ground, at least a tenth of the map and three places.
  const need = Math.max(3, Math.ceil(count / 10));
  let cutoff = farthest;
  const beyond = () => dist.flatMap((d, id) => (d >= cutoff ? [id] : []));
  while (beyond().length < need && cutoff > 1) cutoff--;
  // In one piece: if the far ground is two coasts, the larger coast is what survives.
  const far = new Set(beyond());
  let safe: number[] = [];
  const seen = new Set<number>();
  for (const start of far) {
    if (seen.has(start)) continue;
    const piece = [start];
    seen.add(start);
    for (let head = 0; head < piece.length; head++) {
      for (const next of adjacency[piece[head] as number] ?? []) {
        if (far.has(next) && !seen.has(next)) {
          seen.add(next);
          piece.push(next);
        }
      }
    }
    if (piece.length > safe.length) safe = piece;
  }
  const spared = new Set(safe);

  const steps = [...new Set(dist.filter((_, id) => !spared.has(id)))].sort((a, b) => a - b);
  const waveCount = Math.min(MAX_WAVES, steps.length);
  const waves: TerritoryId[][] = Array.from({ length: waveCount }, () => []);
  for (let id = 0; id < count; id++) {
    if (spared.has(id)) continue;
    // More distances than waves: neighbouring bands go together, nearest first.
    const band = steps.indexOf(dist[id] as number);
    (
      waves[Math.min(waveCount - 1, Math.floor((band * waveCount) / steps.length))] as number[]
    ).push(id);
  }
  return waves.filter((wave) => wave.length > 0);
}

/**
 * A real map, ready for a lobby of `playerCount`. Its starts are a first guess, spread as far
 * apart as the map allows; `assignStarts` replaces them with what the players picked.
 */
export function realMap(
  mapId: string,
  playerCount: number,
  seed: string,
  scenarioId?: string | null,
): GeneratedMap {
  const data = dataFor(mapId);
  if (data === null) throw new Error(`unknown map ${mapId}`);
  const [min, max] = data.players;
  if (!Number.isInteger(playerCount) || playerCount < min || playerCount > max) {
    throw new Error(`${data.name} takes ${min} to ${max} players`);
  }
  const chosen =
    scenarioId === undefined || scenarioId === null
      ? null
      : (SCENARIOS[mapId] ?? []).find((s) => s.id === scenarioId);
  if (chosen === undefined) throw new Error(`unknown scenario ${scenarioId}`);
  if (chosen !== null && playerCount > chosen.powers.length) {
    throw new Error(`${chosen.name} has ${chosen.powers.length} powers, one to a player`);
  }

  const edges: MapEdge[] = data.edges.map(([a, b, sea]) => ({
    a,
    b,
    kind: sea === 1 ? 'sea' : 'land',
  }));
  const nameToId = new Map(data.territories.map((t, id) => [t.n, id]));
  for (const kind of ['river', 'mountain'] as const) {
    for (const [one, other] of BARRIERS[mapId]?.[kind] ?? []) {
      const a = nameToId.get(one);
      const b = nameToId.get(other);
      const edge = edges.find(
        (e) => e.kind === 'land' && ((e.a === a && e.b === b) || (e.a === b && e.b === a)),
      );
      if (edge === undefined) {
        throw new Error(`${one} and ${other} do not share a border for a ${kind} to run along`);
      }
      edge.barrier = kind;
    }
  }
  const adjacency = buildAdjacency(data.territories.length, edges);
  // Which catastrophe this game gets, by its seed: the lobby shows it before anyone picks.
  const drawn = substream(seed, 'catastrophe').pick(CATASTROPHES[mapId] ?? []);
  const idByName = new Map(data.territories.map((t, id) => [t.n, id]));
  const origins = drawn.origins.map((name) => {
    const id = idByName.get(name);
    if (id === undefined)
      throw new Error(`${drawn.name} begins in ${name}, which is not on the map`);
    return id;
  });
  const waves = spreadWaves(adjacency, origins);
  const cities = Object.entries(CITIES[mapId] ?? {}).map(([place, name]) => {
    const territory = idByName.get(place);
    if (territory === undefined) throw new Error(`${name} is in ${place}, which is not on the map`);
    return { territory, name };
  });
  const waveOf = new Array<number>(data.territories.length).fill(-1);
  waves.forEach((wave, index) => {
    for (const id of wave) waveOf[id] = index;
  });

  const territories: Territory[] = data.territories.map((t, id) => ({
    id,
    name: t.n,
    regionId: t.r,
    centroid: t.c,
    polygon: pairs(t.p),
    ...(t.m !== undefined ? { more: t.m.map(pairs) } : {}),
    wave: waveOf[id] as number,
  }));

  const regions: Region[] = data.regions.map((name, id) => {
    const territoryIds = territories.filter((t) => t.regionId === id).map((t) => t.id);
    return {
      id,
      name,
      bonus: regionBonus(territoryIds, adjacency),
      // Spread round the wheel, and stepped so neighbours in the list are not neighbours in hue.
      hue: Math.round((id * 360 * 4) / data.regions.length) % 360,
      territoryIds,
    };
  });

  const map: GeneratedMap = {
    formatVersion: 1,
    seed,
    playerCount,
    radius: data.radius,
    territories,
    edges,
    regions,
    starts: [],
    neutralGarrisons: {},
    collapseWaves: waves,
    adjacency,
    mapId,
    box: data.box,
    seats: data.territories.map((t) => SEATS[mapId]?.[t.n] ?? 1),
    ...(chosen !== null
      ? {
          scenario: {
            id: chosen.id,
            name: chosen.name,
            year: chosen.year,
            line: chosen.line,
            powers: chosen.powers.map(([name, place]) => {
              const territory = idByName.get(place);
              if (territory === undefined) {
                throw new Error(`${name} starts in ${place}, which is not on the map`);
              }
              return { name, territory };
            }),
          },
        }
      : {}),
    cities,
    catastrophe: { id: drawn.id, name: drawn.name, year: drawn.year, line: drawn.line, origins },
  };
  return assignStarts(map, [], seed);
}

/** The power a territory is, in a historical start; null anywhere else. */
export function powerAt(map: GeneratedMap, territory: TerritoryId): string | null {
  return map.scenario?.powers.find((power) => power.territory === territory)?.name ?? null;
}

/**
 * Why `slot` may not start on `territory`, in words for the player, or null if they may.
 * A capital cannot be next door to another: everyone gets one border of breathing room.
 */
export function pickProblem(
  map: GeneratedMap,
  picks: readonly (TerritoryId | null | undefined)[],
  slot: number,
  territory: TerritoryId,
): string | null {
  const place = map.territories[territory];
  if (place === undefined) return 'that is not a place on this map';
  // In a historical start the only places to start are where its powers did, and history put
  // some of them next door to each other.
  const scenario = map.scenario;
  if (scenario !== undefined && !scenario.powers.some((p) => p.territory === territory)) {
    return `${place.name} is not one of the powers of ${scenario.name}`;
  }
  for (let other = 0; other < picks.length; other++) {
    const theirs = picks[other];
    if (other === slot || theirs === null || theirs === undefined) continue;
    if (theirs === territory) return `${place.name} is already taken`;
    if (scenario === undefined && (map.adjacency[territory] ?? []).includes(theirs)) {
      return `${place.name} is right next to ${map.territories[theirs]?.name ?? 'another start'}`;
    }
  }
  return null;
}

/**
 * Gives every seat its start. Seats are served in the draft order; each gets the first place
 * on its list that is still allowed, which means not taken and not next door to a capital
 * already given out. A seat with nothing left on its list, or no list (a bot, a player who
 * never chose), is placed as far from every capital already placed as the map allows, ties
 * broken by the game's seed so two games on one map do not open the same way. Each capital
 * then takes two of its neighbours, and everything unclaimed gets a garrison.
 *
 * Nothing here refuses a wish: by the time this runs the game is starting, and a start
 * somewhere is better than a game that cannot begin.
 */
export function assignStarts(
  map: GeneratedMap,
  picks: readonly StartWish[],
  seed: string,
): GeneratedMap {
  const { adjacency } = map;
  const count = adjacency.length;
  const capitals: (TerritoryId | null)[] = new Array<TerritoryId | null>(map.playerCount).fill(
    null,
  );
  for (const slot of draftOrder(map)) {
    const wish = picks[slot];
    const wanted =
      wish === null || wish === undefined ? [] : typeof wish === 'number' ? [wish] : wish;
    for (const pick of wanted) {
      if (pickProblem(map, capitals, slot, pick) === null) {
        capitals[slot] = pick;
        break;
      }
    }
  }

  const order = substream(seed, 'real-map-starts').shuffle(
    Array.from({ length: count }, (_, id) => id),
  );
  // In a historical start whoever is left takes the powers nobody chose, in their listed order.
  if (map.scenario !== undefined) {
    const free = map.scenario.powers
      .map((power) => power.territory)
      .filter((territory) => !capitals.includes(territory));
    for (let slot = 0; slot < map.playerCount; slot++) {
      if (capitals[slot] === null) capitals[slot] = free.shift() ?? null;
    }
  }
  for (let slot = 0; slot < map.playerCount; slot++) {
    if (capitals[slot] !== null) continue;
    const placed = capitals.filter((c): c is TerritoryId => c !== null);
    const distances = placed.map((c) => bfsDistances(adjacency, c));
    let best = -1;
    let bestScore = -Infinity;
    for (const id of order) {
      if (placed.includes(id)) continue;
      // Far from everyone first; then somewhere with room to grow, not a dead end.
      const nearest =
        distances.length === 0 ? 0 : Math.min(...distances.map((d) => d[id] as number));
      const score = nearest * 100 + Math.min((adjacency[id] ?? []).length, 4);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    capitals[slot] = best;
  }

  const claimed = new Set<TerritoryId>(capitals as TerritoryId[]);
  const rank = new Map(order.map((id, index) => [id, index]));
  const starts: StartingPosition[] = capitals.map((capital, slot) => {
    const home = capital as TerritoryId;
    const extra = [...(adjacency[home] ?? [])]
      .filter((id) => !claimed.has(id))
      .sort((a, b) => (rank.get(a) as number) - (rank.get(b) as number))
      .slice(0, START_EXTRAS);
    for (const id of extra) claimed.add(id);
    return { slot, capital: home, extra };
  });

  const { centre } = graphCentre(adjacency);
  const cityAt = new Set((map.cities ?? []).map((city) => city.territory));
  const neutralGarrisons: Record<TerritoryId, number> = {};
  for (let id = 0; id < count; id++) {
    if (claimed.has(id)) continue;
    // The middle and well-connected crossroads cost more to take, as on the made-up maps,
    // and so does a city: what is worth more is harder to get.
    neutralGarrisons[id] =
      2 +
      (id === centre ? 1 : 0) +
      ((adjacency[id] ?? []).length >= 5 ? 1 : 0) +
      (cityAt.has(id) ? 1 : 0);
  }
  return { ...map, starts, neutralGarrisons };
}
