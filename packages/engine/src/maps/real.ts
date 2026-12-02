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
 * tools/realmaps/build.mjs. Everything a game needs beyond the shapes is worked out here,
 * from the graph alone, by the same rules the made-up maps use: region bonuses from size and
 * exposure, garrisons from how well connected a place is, and a storm that eats the map from
 * its edges toward its middle.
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
import europeJson from './data/europe.js';
import tennesseeJson from './data/tennessee.js';
import usJson from './data/us.js';

/** One map as tools/realmaps/build.mjs writes it: short keys, flat coordinate lists. */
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
 * The storm burns the map inward from its edges. Territories are banded by how many steps
 * they are from the middle; the outermost band goes first. The middle and its neighbours
 * never collapse, so the endgame is fought over the same ground whoever is left.
 */
function collapseWaves(depth: readonly number[]): TerritoryId[][] {
  const deepest = Math.max(...depth);
  const waves: TerritoryId[][] = [];
  for (let d = deepest; d >= 2; d--) {
    const band = depth.flatMap((steps, id) => (steps === d ? [id] : []));
    if (band.length === 0) continue;
    // More bands than waves: the innermost ones go together, last.
    if (waves.length < MAX_WAVES) waves.push(band);
    else (waves[MAX_WAVES - 1] as TerritoryId[]).push(...band);
  }
  for (const wave of waves) wave.sort((a, b) => a - b);
  return waves;
}

/**
 * A real map, ready for a lobby of `playerCount`. Its starts are a first guess, spread as far
 * apart as the map allows; `assignStarts` replaces them with what the players picked.
 */
export function realMap(mapId: string, playerCount: number, seed: string): GeneratedMap {
  const data = dataFor(mapId);
  if (data === null) throw new Error(`unknown map ${mapId}`);
  const [min, max] = data.players;
  if (!Number.isInteger(playerCount) || playerCount < min || playerCount > max) {
    throw new Error(`${data.name} takes ${min} to ${max} players`);
  }

  const edges: MapEdge[] = data.edges.map(([a, b, sea]) => ({
    a,
    b,
    kind: sea === 1 ? 'sea' : 'land',
  }));
  const adjacency = buildAdjacency(data.territories.length, edges);
  const { depth } = graphCentre(adjacency);
  const waves = collapseWaves(depth);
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
  };
  return assignStarts(map, [], seed);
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
  for (let other = 0; other < picks.length; other++) {
    const theirs = picks[other];
    if (other === slot || theirs === null || theirs === undefined) continue;
    if (theirs === territory) return `${place.name} is already taken`;
    if ((map.adjacency[territory] ?? []).includes(theirs)) {
      return `${place.name} is right next to ${map.territories[theirs]?.name ?? 'another start'}`;
    }
  }
  return null;
}

/**
 * Gives every seat its start. A seat that picked gets its pick. A seat that did not (a bot, a
 * player who never chose) is placed as far from every capital already placed as the map
 * allows, ties broken by the game's seed so two games on one map do not open the same way.
 * Each capital then takes two of its neighbours, and everything unclaimed gets a garrison.
 *
 * A pick that breaks the rules (off the map, taken twice, next door to an earlier one) is
 * treated as no pick rather than refused: by the time this runs the game is starting, and a
 * start somewhere is better than a game that cannot begin.
 */
export function assignStarts(
  map: GeneratedMap,
  picks: readonly (TerritoryId | null | undefined)[],
  seed: string,
): GeneratedMap {
  const { adjacency } = map;
  const count = adjacency.length;
  const capitals: (TerritoryId | null)[] = new Array<TerritoryId | null>(map.playerCount).fill(
    null,
  );
  for (let slot = 0; slot < map.playerCount; slot++) {
    const pick = picks[slot];
    if (pick === null || pick === undefined) continue;
    if (pickProblem(map, capitals, slot, pick) === null) capitals[slot] = pick;
  }

  const order = substream(seed, 'real-map-starts').shuffle(
    Array.from({ length: count }, (_, id) => id),
  );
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
  const neutralGarrisons: Record<TerritoryId, number> = {};
  for (let id = 0; id < count; id++) {
    if (claimed.has(id)) continue;
    // The middle and well-connected crossroads cost more to take, as on the made-up maps.
    neutralGarrisons[id] =
      2 + (id === centre ? 1 : 0) + ((adjacency[id] ?? []).length >= 5 ? 1 : 0);
  }
  return { ...map, starts, neutralGarrisons };
}
