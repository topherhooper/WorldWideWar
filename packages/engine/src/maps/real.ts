/**
 * Real maps: the United States by state, Europe by country, Tennessee by county, and the
 * world, where small countries are joined and Russia and Canada are cut in pieces.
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
import worldJson from './atlas/world.js';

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

const SOURCES: readonly string[] = [usJson, europeJson, tennesseeJson, worldJson];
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
export const REAL_MAPS: readonly RealMapInfo[] = ['us', 'europe', 'tennessee', 'world'].map(
  (id) => {
    const data = dataFor(id) as RealMapData;
    return {
      id,
      name: data.name,
      minPlayers: data.players[0],
      maxPlayers: data.players[1],
      territories: data.territories.length,
    };
  },
);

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
  world: [
    {
      id: '1900',
      name: 'The Age of Empire',
      year: '1900',
      line: 'A dozen powers, and very little of the map left unclaimed.',
      powers: [
        ['Britain', 'British Isles'],
        ['Russia', 'Russia'],
        ['The United States', 'United States'],
        ['Qing China', 'China'],
        ['Germany', 'Central Europe'],
        ['Japan', 'Japan'],
        ['France', 'Western Europe'],
        ['The Ottoman Empire', 'Turkey'],
        ['Brazil', 'Brazil'],
        ['Abyssinia', 'Horn of Africa'],
        ['Persia', 'Iran'],
        ['Italy', 'Italy'],
      ],
    },
  ],
};

export interface ScenarioInfo {
  id: string;
  name: string;
  year: string;
  line: string;
  /** The moment it starts from, in a paragraph. */
  story: string;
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
    story: SCENARIO_STORIES[mapId]?.[id] ?? '',
    powers: powers.length,
  }));
}

/**
 * How many seats each place sends, where it is more than one. The United States is the
 * Electoral College as apportioned after the 2020 census (the lower 48 hold 528 of the 538).
 * Europe and Tennessee are by population, about one seat to two million people in Europe and
 * one to seventy thousand in Tennessee, with every place sending at least one. The Europe and
 * Tennessee figures are round and from memory: right in their order, not to the last seat.
 * The world goes by the square root of population (the Penrose rule, proposed for real
 * assemblies of unequal states), so China and India are the great prizes without being the
 * whole game. Those are from memory too.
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
  world: {
    China: 15,
    India: 15,
    'United States': 7,
    Indonesia: 7,
    Pakistan: 6,
    Nigeria: 6,
    Brazil: 6,
    Bangladesh: 5,
    'Central Europe': 5,
    'Horn of Africa': 5,
    Mexico: 5,
    Japan: 4,
    Russia: 4,
    'The Volta': 4,
    Philippines: 4,
    Indochina: 4,
    Egypt: 4,
    'DR Congo': 4,
    Iran: 4,
    Turkey: 4,
    'Western Europe': 4,
    Korea: 4,
    Thailand: 3,
    'British Isles': 3,
    Italy: 3,
    'The Great Lakes': 3,
    Tanzania: 3,
    'South Africa': 3,
    Myanmar: 3,
    Kenya: 3,
    Colombia: 3,
    Iberia: 3,
    'The Balkans': 3,
    'The Levant': 3,
    Arabia: 3,
    'Central America': 3,
    Senegambia: 3,
    Argentina: 3,
    Algeria: 3,
    Sudan: 3,
    Iraq: 3,
    Afghanistan: 3,
    'Eastern Europe': 3,
    Turkestan: 3,
    'Zambia & Malawi': 3,
    'The Caribbean': 3,
    Morocco: 2,
    'South Arabia': 2,
    Peru: 2,
    Malaysia: 2,
    Angola: 2,
    Mozambique: 2,
    'Gulf of Guinea': 2,
    'The Himalayas': 2,
    Venezuela: 2,
    Madagascar: 2,
    Australia: 2,
    Scandinavia: 2,
    Niger: 2,
    Mali: 2,
    'Eastern Canada': 2,
    Kazakhstan: 2,
    Chile: 2,
    Ecuador: 2,
    Zimbabwe: 2,
    Chad: 2,
    Siberia: 2,
    'The Caucasus': 2,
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
  world: {
    'United States': 'New York',
    Mexico: 'Mexico City',
    Brazil: 'São Paulo',
    Argentina: 'Buenos Aires',
    Peru: 'Lima',
    'British Isles': 'London',
    'Western Europe': 'Paris',
    'Central Europe': 'Berlin',
    Italy: 'Rome',
    Russia: 'Moscow',
    Turkey: 'Istanbul',
    Egypt: 'Cairo',
    Nigeria: 'Lagos',
    'DR Congo': 'Kinshasa',
    Kenya: 'Nairobi',
    'South Africa': 'Johannesburg',
    Arabia: 'Mecca',
    Iran: 'Tehran',
    India: 'Mumbai',
    China: 'Shanghai',
    Japan: 'Tokyo',
    Thailand: 'Bangkok',
    Indonesia: 'Jakarta',
    Australia: 'Sydney',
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
  world: {
    river: [
      ['United States', 'Mexico'], // the Rio Grande
      ['Paraguay', 'Argentina'], // the Paraná
      ['Uruguay', 'Argentina'], // the Uruguay
      ['Mauritania', 'Senegambia'], // the Senegal
      ['Gulf of Guinea', 'DR Congo'], // the Congo
      ['Zambia & Malawi', 'Zimbabwe'], // the Zambezi
      ['Zimbabwe', 'South Africa'], // the Limpopo
      ['Namibia', 'South Africa'], // the Orange
      ['Turkestan', 'Afghanistan'], // the Oxus
      ['Thailand', 'Indochina'], // the Mekong
      ['Russian Far East', 'China'], // the Amur
      ['China', 'Korea'], // the Yalu
    ],
    mountain: [
      ['Chile', 'Argentina'], // the Andes
      ['Chile', 'Bolivia'],
      ['Iberia', 'Western Europe'], // the Pyrenees
      ['Italy', 'Western Europe'], // the Alps
      ['Italy', 'Central Europe'],
      ['Russia', 'The Caucasus'], // the Caucasus
      ['Russia', 'Siberia'], // the Urals
      ['Morocco', 'Algeria'], // the Atlas
      ['Sudan', 'Horn of Africa'], // the Ethiopian highlands
      ['Iraq', 'Iran'], // the Zagros
      ['Afghanistan', 'Pakistan'], // the Hindu Kush
      ['Kazakhstan', 'China'], // the Tian Shan
      ['Turkestan', 'China'],
      ['Pakistan', 'China'], // the Karakoram
      ['India', 'China'], // the Himalayas
      ['The Himalayas', 'China'],
      ['India', 'Myanmar'], // the Patkai
    ],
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
      id: 'christmas-flood',
      name: 'The Christmas Flood',
      year: '1717',
      line: 'A storm tide came over the dykes on Christmas night.',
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
  world: [
    {
      id: 'krakatoa',
      name: 'Krakatoa',
      year: '1883',
      line: 'The island blew itself apart, and sunsets were red around the world for a year.',
      origins: ['Indonesia'],
    },
    {
      id: 'justinian',
      name: 'The Plague of Justinian',
      year: '541',
      line: 'It came up out of Egypt on the grain ships.',
      origins: ['Egypt'],
    },
    {
      id: 'lisbon-1755',
      name: 'The Lisbon Earthquake',
      year: '1755',
      line: 'On All Saints’ Day the city shook, then flooded, then burned.',
      origins: ['Iberia'],
    },
    {
      id: 'laki',
      name: 'The Laki Fires',
      year: '1783',
      line: 'The ground split open in Iceland and its haze lay over the north all summer.',
      origins: ['Iceland'],
    },
    {
      id: 'shaanxi-1556',
      name: 'The Shaanxi Earthquake',
      year: '1556',
      line: 'It struck in the night, in a country of homes dug into the hills.',
      origins: ['China'],
    },
    {
      id: 'kanto-1923',
      name: 'The Great Kantō Earthquake',
      year: '1923',
      line: 'It came at noon, with every stove in Tokyo lit for lunch.',
      origins: ['Japan'],
    },
    {
      id: 'cocoliztli',
      name: 'The Great Pestilence',
      year: '1545',
      line: 'A fever with no name in Spanish went through the valley of Mexico.',
      origins: ['Mexico'],
    },
  ],
};

/**
 * A catastrophe spreads from where it began, a border at a time. Territories are banded by
 * how many steps they are from its origin; the nearest band goes first. The ground farthest
 * from it is never reached, and is always one piece, so the endgame has somewhere to happen.
 * No place outlasts all of its neighbours: see the end of the function.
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
  // In one piece: if the far ground is two coasts, the larger coast is what survives. On a
  // map that goes round (the world), the far ground can be several small coasts, none of them
  // big enough; then the catastrophe stops a step sooner, until one is.
  const largestPiece = (): number[] => {
    const far = new Set(beyond());
    let best: number[] = [];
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
      if (piece.length > best.length) best = piece;
    }
    return best;
  };
  let safe = largestPiece();
  while (safe.length < need && cutoff > 1) {
    cutoff--;
    safe = largestPiece();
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
  // Nobody is left standing alone. A place farther from the origin than every one of its
  // neighbours would outlast them all, with armies on it and nowhere to send them, so it goes
  // with the last of its neighbours instead.
  const waveOf = new Array<number>(count).fill(Infinity);
  waves.forEach((wave, index) => {
    for (const id of wave) waveOf[id] = index;
  });
  for (let id = 0; id < count; id++) {
    if (spared.has(id)) continue;
    const last = Math.max(...(adjacency[id] ?? []).map((near) => waveOf[near] as number));
    if (last >= (waveOf[id] as number)) continue;
    const from = waves[waveOf[id] as number] as number[];
    from.splice(from.indexOf(id), 1);
    (waves[last] as number[]).push(id);
    waveOf[id] = last;
  }
  return waves.filter((wave) => wave.length > 0).map((wave) => wave.sort((x, y) => x - y));
}

/**
 * The longer telling of each catastrophe and each historical start, for the lobby, where
 * people read before they choose. Keyed by map, then by id. Written from memory and kept to
 * what is well attested; figures are the commonly given ones.
 */
const CATASTROPHE_STORIES: Record<string, Record<string, string>> = {
  us: {
    'dust-bowl':
      'High wheat prices in the 1910s and 20s brought the plough to millions of acres of shortgrass prairie on the southern plains. When drought came in 1931 there was nothing left to hold the soil down. On Black Sunday, 14 April 1935, a wall of dust crossed Oklahoma and the Texas panhandle and turned the afternoon to night; the year before, dust from the plains had fallen on ships out in the Atlantic. By 1940 some two and a half million people had left the plains states.',
    'mississippi-1927':
      'After months of rain the levees failed in well over a hundred places between Illinois and the Gulf. Water covered about 27,000 square miles, thirty feet deep in places, and stayed into the summer. More than 600,000 people were driven from their homes, most of them Black families of the Delta, many held in camps on the levees. It led to the Flood Control Act of 1928, and it sent a great many of those families north for good.',
    'san-francisco-1906':
      'At 5:12 on the morning of 18 April 1906 the San Andreas Fault slipped along nearly 300 miles. The shaking lasted less than a minute. The fires lasted three days, fed by broken gas mains while the water mains lay broken too. About 3,000 people died, some 28,000 buildings were lost, and more than half of the city’s 400,000 people were left without a home.',
    'new-madrid':
      'Between December 1811 and February 1812 three earthquakes of about magnitude 7 struck the Mississippi valley near New Madrid, Missouri, with thousands of aftershocks between them. They are said to have rung church bells as far away as Boston. The river ran backwards for a few hours, islands vanished, and the ground dropped far enough in Tennessee to make a lake. Few died, only because few people lived there yet.',
    'galveston-1900':
      'Galveston was the richest port in Texas, built on a sandbar less than nine feet above the sea. On 8 September 1900 a hurricane pushed a surge of fifteen feet across the whole island. Between 6,000 and 12,000 people died; it is still the deadliest natural disaster in the history of the United States. The city raised itself behind a seawall afterwards, but the trade had already gone up the bayou to Houston.',
  },
  europe: {
    'black-death':
      'Genoese galleys from the Black Sea brought plague to Messina in October 1347. Within five years it had reached every corner of Europe and killed somewhere between a third and a half of its people. Whole villages were left empty. With so few hands to work the land, wages rose, and in the west serfdom began to come apart.',
    laki: 'On 8 June 1783 a fissure 27 kilometres long opened in the south of Iceland and poured out lava and gas for eight months. The poisoned grass killed more than half of Iceland’s livestock, and the famine that followed killed about a fifth of its people. A sulphurous haze lay over Europe all that summer and people died of it as far away as England. The bitter winter and failed harvests that came after are sometimes counted among the troubles that brought France to 1789.',
    'lisbon-1755':
      'On the morning of 1 November 1755, with the churches full for All Saints’ Day, one of the strongest earthquakes Europe has known struck off the coast of Portugal. Forty minutes later the sea came up the Tagus, and then fires burned for days. Tens of thousands died and most of Lisbon was destroyed. Voltaire wrote Candide in its shadow, and the rebuilding under the Marquis of Pombal gave Europe some of its first buildings designed to stand through an earthquake.',
    'christmas-flood':
      'On the night of 24 December 1717 a north-westerly gale drove the North Sea over the dykes from the Netherlands to Denmark. Around 14,000 people drowned, most of them asleep, in the low marshes of Groningen, East Frisia and Schleswig-Holstein, along with their cattle. Whole parishes were under water into the new year, and a second storm tide in February undid what had been mended.',
  },
  tennessee: {
    'new-madrid':
      'The earthquakes that shook Missouri in the winter of 1811–12 dropped a stretch of forest in Tennessee’s northwest corner by several feet. The Mississippi, which ran backwards for a few hours, poured in, and the drowned cypress woods became Reelfoot Lake. This was Chickasaw country then, and the lake carries the name of a chief in a legend told about that winter.',
    'yellow-fever-1878':
      'Yellow fever came up the Mississippi from New Orleans in the summer of 1878. More than half of the 47,000 people of Memphis fled within days. Of those who stayed, about 17,000 caught it and more than 5,000 died. The city went bankrupt and gave up its charter the next year, and then rebuilt itself around one of the first modern sewer systems in the country.',
    'flood-1867':
      'In March 1867, after days of rain on melting snow, the Tennessee River rose to about 58 feet at Chattanooga, nearly twice its flood stage and the highest ever measured there. The middle of the town was under water, the military bridge left from the war was carried away, and boats went down Market Street. It is the flood the dams of the Tennessee Valley Authority were later built to hold.',
  },
  world: {
    krakatoa:
      'On 27 August 1883 the volcano in the Sunda Strait, between Java and Sumatra, exploded with a sound heard nearly 3,000 miles away on the island of Rodrigues. Waves a hundred feet high destroyed 165 towns and villages along the coasts and killed more than 36,000 people. Its ash went round the globe, cooled the summers that followed, and turned sunsets red for years.',
    justinian:
      'Plague appeared at Pelusium, at the mouth of the Nile, in 541 and reached Constantinople with the grain fleet the next spring. At its height the capital is said to have buried thousands a day; the emperor Justinian caught it and lived. It came back in waves for two centuries. How many it killed is still argued over, with the older estimates running to tens of millions.',
    'lisbon-1755':
      'On the morning of 1 November 1755, with the churches full for All Saints’ Day, one of the strongest earthquakes Europe has known struck off the coast of Portugal. Forty minutes later the sea came up the Tagus, and then fires burned for days. Tens of thousands died and most of Lisbon was destroyed. The waves crossed the Atlantic to the Caribbean, and the news shook the confidence of a whole century: Voltaire wrote Candide in its shadow.',
    laki: 'On 8 June 1783 a fissure 27 kilometres long opened in the south of Iceland and poured out lava and gas for eight months. The poisoned grass killed more than half of Iceland’s livestock, and the famine that followed killed about a fifth of its people. Its haze lay over the whole north that summer, and the cold and failed harvests that came after were felt from Europe to the Nile.',
    'shaanxi-1556':
      'On the night of 23 January 1556 an earthquake struck the valley of the Wei River in Shaanxi. Millions of people there lived in yaodongs, homes cut into cliffs of soft loess, and the cliffs came down on them as they slept. The records of the Ming court count some 830,000 dead. It is the deadliest earthquake in recorded history.',
    'kanto-1923':
      'Two minutes before noon on 1 September 1923 an earthquake struck beneath Sagami Bay. Cooking fires spread through the wooden streets of Tokyo and Yokohama and joined into firestorms; one of them killed some 38,000 people sheltering together on a single open ground. More than 100,000 died in all. In the panic afterwards, rumour turned on the Koreans living in the city, and mobs murdered thousands of them.',
    cocoliztli:
      'In 1545 an illness the Aztecs called cocoliztli, the pestilence, broke out in the highlands of New Spain: fever, bleeding, and death within days. Over the next few years it killed perhaps twelve to fifteen million people, most of those whom smallpox had spared a generation earlier. What it was is still argued; a strain of salmonella found in burials from those years is the leading suspect.',
  },
};

const SCENARIO_STORIES: Record<string, Record<string, string>> = {
  us: {
    '1861':
      'In June 1858 Abraham Lincoln told the Republicans of Illinois that a house divided against itself cannot stand. Two and a half years later he was elected president without a single electoral vote from the South, and by February 1861 seven states had left the Union; four more followed after Fort Sumter in April. Here the country starts already in its pieces: the Union and the Confederacy, the border states both of them wanted, Texas and California far from either, New England and the Old Northwest, and the territories still to be decided. Every player is one of them, and starts where it did.',
  },
  europe: {
    '1914':
      'By 1914 the great powers of Europe had bound themselves into two camps: France, Russia and Britain in one; Germany and Austria-Hungary in the other, with Italy pledged to them and the Ottoman Empire courted by both. On 28 June the heir to the Austrian throne was shot in Sarajevo. Within six weeks the promises had been called in one after another and the continent was at war. Here the seven start where they stood that summer. The alliances are yours to make again, or not.',
  },
  tennessee: {
    cities:
      'Tennessee counts itself as three states in one: the mountains of the East, the rolling Middle, and the West along the Mississippi, the three stars on its flag. Each has a capital in all but name, Knoxville, Nashville and Memphis, with Chattanooga keeping the southern gate. Here every player is one of the state’s cities and starts in its own county; the smaller cities join as the table grows.',
  },
  world: {
    '1900':
      'In 1900 a handful of capitals ruled most of the earth. Britain alone held about a fifth of it; Africa had been divided at a conference table in Berlin fifteen years before; and an army of eight nations was marching on Beijing to put down the Boxers. The old empires, Qing, Ottoman and Persian, were being picked at. The new ones, Germany, Japan and the United States, wanted their share. Abyssinia had just beaten Italy at Adwa to stay free. Every player is one of the twelve.',
  },
};

/** A catastrophe a map can be given, as the lobby lists it. */
export interface CatastropheInfo {
  id: string;
  name: string;
  year: string;
  line: string;
  /** What happened, in a paragraph. */
  story: string;
}

/** The catastrophes of a map, any of which a game on it may draw or its host may choose. */
export function catastrophesFor(mapId: string): CatastropheInfo[] {
  return (CATASTROPHES[mapId] ?? []).map(({ id, name, year, line }) => ({
    id,
    name,
    year,
    line,
    story: CATASTROPHE_STORIES[mapId]?.[id] ?? '',
  }));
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
  catastropheId?: string | null,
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
  // Unless the host chose one.
  const drawn =
    catastropheId === undefined || catastropheId === null
      ? substream(seed, 'catastrophe').pick(CATASTROPHES[mapId] ?? [])
      : (CATASTROPHES[mapId] ?? []).find((c) => c.id === catastropheId);
  if (drawn === undefined) throw new Error(`unknown catastrophe ${catastropheId}`);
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
