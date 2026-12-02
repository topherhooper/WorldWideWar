import { describe, expect, it } from 'vitest';
import { realMap } from '@www/engine';
import type { BattleReport, TurnReport } from '@www/engine';

import { holdings, snapshots, type ReplayFrame } from './replayStrip.js';

const map = realMap('us', 2, 'replay');
const count = map.territories.length;
const id = (name: string) => map.territories.find((t) => t.name === name)?.id as number;

const report = (turn: number, over: Partial<TurnReport> = {}): TurnReport => ({
  turn,
  headline: '',
  pacts: [],
  tiers: [],
  revealedTopic: null,
  clashes: [],
  battles: [],
  quietMoves: 0,
  plunder: [],
  world: [],
  result: null,
  ...over,
});
const took = (territory: number, winner: number | null): BattleReport => ({
  territory,
  sides: [],
  winner,
  casualties: 0,
  previousOwner: null,
  captured: true,
  salience: 1,
});
const frame = (
  r: TurnReport,
  exact?: { owner: (number | null)[]; collapsed: boolean[] },
): ReplayFrame => ({
  turn: r.turn,
  report: r,
  owner: exact?.owner ?? null,
  collapsed: exact?.collapsed ?? null,
});

describe('the replay', () => {
  it('opens on the starts, before anyone has moved', () => {
    const [opening] = snapshots(map, []);
    for (const start of map.starts) {
      expect(opening?.owner[start.capital]).toBe(start.slot);
      for (const extra of start.extra) expect(opening?.owner[extra]).toBe(start.slot);
    }
    expect(opening?.collapsed.some(Boolean)).toBe(false);
    expect(holdings(opening as never, 2)).toEqual(map.starts.map((s) => 1 + s.extra.length));
  });

  it('works an old turn out from its report: captures change hands, the storm takes land', () => {
    const ohio = id('Ohio');
    const maine = id('Maine');
    const strip = snapshots(map, [
      frame(report(1, { battles: [took(ohio, 1), { ...took(id('Iowa'), 0), captured: false }] })),
      frame(
        report(2, { world: [{ kind: 'storm', wave: 0, territories: [maine], armiesLost: 0 }] }),
      ),
    ]);
    expect(strip).toHaveLength(3);
    expect(strip[1]?.owner[ohio]).toBe(1);
    // A battle that was held changes nothing.
    expect(strip[1]?.owner[id('Iowa')]).toBe(strip[0]?.owner[id('Iowa')]);
    expect(strip[2]?.collapsed[maine]).toBe(true);
    expect(strip[2]?.owner[maine]).toBeNull();
    // Each turn builds on the last, and none of them rewrites an earlier one.
    expect(strip[2]?.owner[ohio]).toBe(1);
    expect(strip[0]?.owner[ohio]).not.toBe(1);
  });

  it("takes the server's map for a turn that has one, over working it out", () => {
    const exact = {
      owner: new Array<number | null>(count).fill(1),
      collapsed: new Array<boolean>(count).fill(false),
    };
    const strip = snapshots(map, [frame(report(1, { battles: [took(id('Ohio'), 0)] }), exact)]);
    expect(strip[1]).toEqual(exact);
    expect(holdings(strip[1] as never, 2)).toEqual([0, count]);
  });

  it("does not count sunk land as anyone's", () => {
    const owner = new Array<number | null>(count).fill(0);
    const collapsed = new Array<boolean>(count).fill(false);
    collapsed[0] = true;
    expect(holdings({ owner, collapsed }, 2)).toEqual([count - 1, 0]);
  });
});
