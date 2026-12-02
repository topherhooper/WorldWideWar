import type { GeneratedMap, TurnReport } from '@www/engine';

/** The map at one moment of a game: who holds each territory, and which the storm has taken. */
export interface Snapshot {
  owner: (number | null)[];
  collapsed: boolean[];
}

export interface ReplayFrame {
  turn: number;
  report: TurnReport;
  owner: (number | null)[] | null;
  collapsed: boolean[] | null;
}

/**
 * A finished game as a strip of maps: how it opened, then how it stood after each turn.
 *
 * Turns played since the server started keeping the map with each report carry it exactly.
 * For older turns the map is worked out from the report: a battle that captured a place
 * hands it to the winner, and a storm takes what it took. That misses nothing the report
 * records, but it is a reconstruction, which is why the exact map wins wherever there is one.
 *
 * Pure: the same map and frames always give the same strip.
 */
export function snapshots(map: GeneratedMap, frames: readonly ReplayFrame[]): Snapshot[] {
  const count = map.territories.length;
  const opening: Snapshot = {
    owner: new Array<number | null>(count).fill(null),
    collapsed: new Array<boolean>(count).fill(false),
  };
  for (const start of map.starts) {
    opening.owner[start.capital] = start.slot;
    for (const id of start.extra) opening.owner[id] = start.slot;
  }

  const out: Snapshot[] = [opening];
  for (const frame of frames) {
    const before = out[out.length - 1] as Snapshot;
    if (frame.owner !== null && frame.collapsed !== null) {
      out.push({ owner: frame.owner, collapsed: frame.collapsed });
      continue;
    }
    const owner = [...before.owner];
    const collapsed = [...before.collapsed];
    for (const battle of frame.report.battles) {
      if (battle.captured) owner[battle.territory] = battle.winner;
    }
    for (const event of frame.report.world) {
      if (event.kind !== 'storm') continue;
      for (const id of event.territories) {
        collapsed[id] = true;
        owner[id] = null;
      }
    }
    out.push({ owner, collapsed });
  }
  return out;
}

/** How many territories each seat holds in a snapshot. */
export function holdings(snapshot: Snapshot, seats: number): number[] {
  const held = new Array<number>(seats).fill(0);
  snapshot.owner.forEach((slot, id) => {
    if (slot !== null && snapshot.collapsed[id] !== true) held[slot] = (held[slot] ?? 0) + 1;
  });
  return held;
}
