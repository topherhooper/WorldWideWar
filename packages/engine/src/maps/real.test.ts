import { describe, expect, it } from 'vitest';

import { bfsDistances, isConnected } from '../graph.js';
import { validateStructure } from '../mapgen/validate.js';
import { rulesFor } from '../constants.js';
import { cityIncomeFor, computeIncome } from '../income.js';
import { createInitialState } from '../setup.js';
import { emptyOrders } from '../orders.js';
import { resolveTurn } from '../resolve.js';
import { seatsHeld, seatsStanding } from '../seats.js';
import { playBotGame } from '../simulate.js';
import { checkVictory, rankPlayers } from '../victory.js';
import {
  catastrophesFor,
  assignStarts,
  draftOrder,
  pickProblem,
  powerAt,
  REAL_MAPS,
  realMap,
  realMapInfo,
  scenariosFor,
} from './real.js';

const idOf = (map: ReturnType<typeof realMap>, name: string): number => {
  const found = map.territories.find((t) => t.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found.id;
};

describe('the history', () => {
  it('is told for every catastrophe and every historical start, and none is in living memory', () => {
    for (const info of REAL_MAPS) {
      for (const one of catastrophesFor(info.id)) {
        expect(one.story.length, `${info.id}/${one.id}`).toBeGreaterThan(200);
        expect(Number(one.year.slice(0, 4))).toBeLessThan(1940);
      }
      for (const start of scenariosFor(info.id)) {
        expect(start.story.length, `${info.id}/${start.id}`).toBeGreaterThan(200);
      }
    }
  });
});

describe('a chosen catastrophe', () => {
  it('is the one the map gets, whatever the seed would have drawn', () => {
    const all = catastrophesFor('us');
    expect(all.length).toBeGreaterThan(1);
    for (const one of all) {
      expect(realMap('us', 4, 'same seed', null, one.id).catastrophe?.id).toBe(one.id);
    }
    expect(() => realMap('us', 4, 's', null, 'black-death')).toThrow(/unknown catastrophe/);
  });
});

describe('the world', () => {
  const world = realMap('world', 6, 'w');
  const touches = (a: string, b: string) =>
    (world.adjacency[idOf(world, a)] ?? []).includes(idOf(world, b));

  it('joins small countries, and cuts Russia and Canada in pieces that meet', () => {
    expect(world.territories).toHaveLength(88);
    expect(touches('Russia', 'Siberia')).toBe(true);
    expect(touches('Siberia', 'Russian Far East')).toBe(true);
    // The pieces touch only the neighbours on their own stretch of the border.
    expect(touches('Russia', 'Russian Far East')).toBe(false);
    expect(touches('Russia', 'Scandinavia')).toBe(true);
    expect(touches('Siberia', 'Scandinavia')).toBe(false);
    expect(touches('Russian Far East', 'Korea')).toBe(true);
    expect(touches('Russia', 'Korea')).toBe(false);
    expect(touches('Western Canada', 'Eastern Canada')).toBe(true);
    expect(touches('Alaska', 'Western Canada')).toBe(true);
    expect(touches('Alaska', 'Eastern Canada')).toBe(false);
    // A joined territory has its members' borders: France's and the Low Countries'.
    for (const n of ['Iberia', 'Italy', 'Central Europe']) {
      expect(touches('Western Europe', n)).toBe(true);
    }
    // French Guiana is drawn with the Guianas, not with France.
    expect(touches('The Guianas', 'Brazil')).toBe(true);
    expect(touches('Western Europe', 'Brazil')).toBe(false);
  });

  it('goes round: Alaska meets Russia across the strait, and every place can be reached', () => {
    expect(touches('Alaska', 'Russian Far East')).toBe(true);
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length > 0) {
      for (const next of world.adjacency[queue.pop() as number] ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(88);
  });

  it('plays at every table size, with or without its historical start', () => {
    for (let players = 3; players <= 12; players++) {
      expect(realMap('world', players, 'sizes').starts).toHaveLength(players);
      const empire = realMap('world', players, 'sizes', '1900');
      const powers = empire.scenario?.powers.map((p) => p.territory) ?? [];
      for (const start of empire.starts) expect(powers).toContain(start.capital);
    }
    expect(() => realMap('world', 2, 's')).toThrow(/3 to 12 players/);
  });
});

describe('the real maps', () => {
  it('are the United States, Europe and Tennessee, with the places you would expect', () => {
    expect(REAL_MAPS.map((m) => m.id)).toEqual(['us', 'europe', 'tennessee', 'world']);
    expect(realMap('us', 4, 's').territories).toHaveLength(48);
    expect(realMap('tennessee', 4, 's').territories).toHaveLength(95);
    const us = realMap('us', 4, 's');
    // Borders are the real ones: Tennessee touches its eight neighbours and no others.
    const neighbours = (us.adjacency[idOf(us, 'Tennessee')] ?? [])
      .map((id) => us.territories[id]?.name)
      .sort();
    expect(neighbours).toEqual([
      'Alabama',
      'Arkansas',
      'Georgia',
      'Kentucky',
      'Mississippi',
      'Missouri',
      'North Carolina',
      'Virginia',
    ]);
    // Four Corners is a point, not a border.
    expect(us.adjacency[idOf(us, 'Arizona')]).not.toContain(idOf(us, 'Colorado'));
    const europe = realMap('europe', 4, 's');
    expect(europe.adjacency[idOf(europe, 'France')]).toContain(idOf(europe, 'Spain'));
    // The Channel is a sea lane, not a land border.
    expect(
      europe.edges.find(
        (e) =>
          [e.a, e.b].includes(idOf(europe, 'France')) &&
          [e.a, e.b].includes(idOf(europe, 'United Kingdom')),
      )?.kind,
    ).toBe('sea');
    expect(realMap('tennessee', 4, 's').territories.some((t) => t.name === 'Davidson')).toBe(true);
  });

  it('refuse a map that does not exist and a table the map cannot seat', () => {
    expect(() => realMap('atlantis', 4, 's')).toThrow(/unknown map/);
    expect(() => realMap('us', 9, 's')).toThrow(/2 to 8 players/);
    expect(() => realMap('tennessee', 3, 's')).toThrow(/4 to 12 players/);
    expect(realMapInfo('atlantis')).toBeNull();
  });

  for (const info of REAL_MAPS) {
    describe(info.name, () => {
      const counts = Array.from(
        { length: info.maxPlayers - info.minPlayers + 1 },
        (_, i) => info.minPlayers + i,
      );

      it('is one connected map of contiguous regions at every table size', () => {
        for (const players of counts) {
          const map = realMap(info.id, players, `seed-${players}`);
          expect(isConnected(map.adjacency)).toBe(true);
          expect(validateStructure(map)).toEqual([]);
          expect(map.territories).toHaveLength(info.territories);
          expect(map.regions.every((r) => r.bonus >= 2 && r.bonus <= 8)).toBe(true);
          expect(new Set(map.territories.flatMap((t) => [t.regionId])).size).toBe(
            map.regions.length,
          );
        }
      });

      it('places everyone apart, with two neighbours each and a garrison everywhere else', () => {
        for (const players of counts) {
          const map = realMap(info.id, players, `seed-${players}`);
          expect(map.starts.map((s) => s.slot)).toEqual(
            counts.slice(0, 0).concat(Array.from({ length: players }, (_, i) => i)),
          );
          const capitals = map.starts.map((s) => s.capital);
          expect(new Set(capitals).size).toBe(players);
          for (const capital of capitals) {
            const dist = bfsDistances(map.adjacency, capital);
            for (const other of capitals) {
              if (other !== capital) expect(dist[other]).toBeGreaterThanOrEqual(2);
            }
          }
          const claimed = map.starts.flatMap((s) => [s.capital, ...s.extra]);
          expect(new Set(claimed).size).toBe(claimed.length);
          for (const start of map.starts) {
            expect(start.extra.length).toBeGreaterThan(0);
            for (const id of start.extra) expect(map.adjacency[start.capital]).toContain(id);
          }
          expect(Object.keys(map.neutralGarrisons)).toHaveLength(info.territories - claimed.length);
        }
      });

      it('is taken by a real catastrophe, from where it began, and never all of it', () => {
        const names = new Set<string>();
        for (let n = 0; n < 40; n++) {
          const map = realMap(info.id, info.minPlayers, `disaster-${n}`);
          const disaster = map.catastrophe;
          if (disaster === undefined) throw new Error('no catastrophe');
          names.add(disaster.name);
          expect(disaster.line.length).toBeGreaterThan(10);
          expect(disaster.origins.length).toBeGreaterThan(0);
          // It begins where it began: the origin is in the first wave.
          for (const origin of disaster.origins) expect(map.collapseWaves[0]).toContain(origin);
          expect(map.collapseWaves.length).toBeGreaterThan(1);
          expect(map.collapseWaves.length).toBeLessThanOrEqual(6);
          const inWave = map.collapseWaves.flat();
          expect(new Set(inWave).size).toBe(inWave.length);
          map.collapseWaves.forEach((wave, index) => {
            for (const id of wave) expect(map.territories[id]?.wave).toBe(index);
          });
          // It spreads outward: nothing in a later wave is nearer the origin than an earlier one.
          const steps = disaster.origins
            .map((origin) => bfsDistances(map.adjacency, origin))
            .reduce((near, d) => near.map((n2, id) => Math.min(n2, d[id] as number)));
          // A dead end, farther out than all its neighbours, is the exception: it goes with the
          // last of them, not after.
          const deadEnd = (id: number) =>
            (map.adjacency[id] ?? []).every(
              (near) => (steps[near] as number) < (steps[id] as number),
            );
          for (let w = 1; w < map.collapseWaves.length; w++) {
            const earlier = Math.max(
              ...(map.collapseWaves[w - 1] as number[])
                .filter((id) => !deadEnd(id))
                .map((id) => steps[id] as number),
            );
            const later = Math.min(
              ...(map.collapseWaves[w] as number[]).map((id) => steps[id] as number),
            );
            expect(later).toBeGreaterThan(earlier);
          }
          // What it never reaches is one piece of ground, a tenth of the map or more.
          const safe = map.territories.filter((t) => t.wave === -1).map((t) => t.id);
          expect(safe.length).toBeGreaterThanOrEqual(Math.max(3, Math.ceil(info.territories / 10)));
          const survivors = new Set(safe);
          const reach = bfsDistances(map.adjacency, safe[0] as number, (id) => survivors.has(id));
          expect(safe.every((id) => (reach[id] as number) >= 0)).toBe(true);
        }
        // Different games draw different ones.
        expect(names.size).toBeGreaterThan(1);
      });

      it('never leaves a place standing with every neighbour under water', () => {
        for (const disaster of catastrophesFor(info.id)) {
          const map = realMap(info.id, info.minPlayers, 'stranded', null, disaster.id);
          const gone = new Set<number>();
          for (const wave of map.collapseWaves) {
            for (const id of wave) gone.add(id);
            const stranded = map.territories
              .filter((t) => !gone.has(t.id))
              .filter((t) => (map.adjacency[t.id] ?? []).every((near) => gone.has(near)))
              .map((t) => `${t.name} in ${disaster.name}`);
            expect(stranded).toEqual([]);
          }
        }
      });

      it('draws the same catastrophe for the same seed', () => {
        expect(realMap(info.id, info.minPlayers, 'again').catastrophe).toEqual(
          realMap(info.id, info.minPlayers, 'again').catastrophe,
        );
      });

      it('plays a whole game of bots without falling over, small table and full', () => {
        for (const players of [info.minPlayers, info.maxPlayers]) {
          const map = realMap(info.id, players, `bots-${players}`);
          const game = playBotGame({ seed: `bots-${players}`, playerCount: players, map });
          expect(game.turns).toBeGreaterThan(0);
        }
      });
    });
  }
});

describe('ports', () => {
  const lanes = (mapId: string, place: string): string[] => {
    const map = realMap(mapId, realMapInfo(mapId)?.minPlayers ?? 2, 'ports');
    const at = map.territories.findIndex((t) => t.name === place);
    return map.edges
      .filter((e) => e.kind === 'sea' && (e.a === at || e.b === at))
      .map((e) => map.territories[e.a === at ? e.b : e.a]?.name ?? '')
      .sort();
  };

  it('give Portugal a way out by sea that does not end in France', () => {
    expect(lanes('europe', 'Portugal')).toEqual(['France', 'United Kingdom']);
    expect(lanes('europe', 'Spain')).toEqual(['Italy', 'United Kingdom']);
  });

  it('open the coasts that had one way out or none by sea', () => {
    expect(lanes('europe', 'Netherlands')).toEqual(['United Kingdom']);
    expect(lanes('europe', 'Finland')).toEqual(['Estonia']);
    expect(lanes('us', 'Florida')).toEqual(['Louisiana', 'South Carolina']);
    expect(lanes('us', 'Michigan')).toEqual(['Illinois', 'Minnesota']);
    expect(lanes('us', 'Washington')).toEqual(['California']);
    expect(lanes('world', 'Iberia')).toEqual(['British Isles', 'Morocco']);
    expect(lanes('world', 'Japan')).toEqual(['China', 'Korea', 'Russian Far East']);
  });
});

describe('historical starts', () => {
  it('offer Europe 1914 with its seven great powers, and one for each other map', () => {
    expect(scenariosFor('europe')).toEqual([
      expect.objectContaining({ id: '1914', name: 'The Great Powers', powers: 7 }),
    ]);
    expect(scenariosFor('us')[0]).toMatchObject({ id: '1861', powers: 8 });
    expect(scenariosFor('tennessee')[0]?.powers).toBe(12);
    expect(scenariosFor('atlantis')).toEqual([]);
    // Every map can seat its largest table from its scenario's powers.
    for (const info of REAL_MAPS) {
      const scenario = scenariosFor(info.id)[0];
      if (scenario === undefined) throw new Error('no scenario');
      expect(scenario.powers).toBeGreaterThanOrEqual(info.maxPlayers);
      expect(realMap(info.id, info.maxPlayers, 's', scenario.id).scenario?.powers).toHaveLength(
        scenario.powers,
      );
    }
  });

  it('start every seat where a power did, neighbours or not', () => {
    const map = realMap('europe', 7, '1914', '1914');
    const capitals = map.starts.map((start) => start.capital);
    expect([...capitals].sort()).toEqual(
      (map.scenario?.powers ?? []).map((p) => p.territory).sort(),
    );
    // Germany and France share a border and both start there: history is not spread out.
    expect(map.adjacency[idOf(map, 'Germany')]).toContain(idOf(map, 'France'));
    expect(powerAt(map, idOf(map, 'Austria'))).toBe('Austria-Hungary');
    expect(powerAt(map, idOf(map, 'Spain'))).toBeNull();
    // Nobody starts on the same ground twice, extras included.
    const claimed = map.starts.flatMap((start) => [start.capital, ...start.extra]);
    expect(new Set(claimed).size).toBe(claimed.length);
  });

  it('let a seat ask for a power, give a clash to whoever is earlier, and nothing else', () => {
    const map = realMap('europe', 4, 'draft', '1914');
    const [uk, fr, es] = ['United Kingdom', 'France', 'Spain'].map((n) => idOf(map, n)) as [
      number,
      number,
      number,
    ];
    expect(pickProblem(map, [], 0, es)).toBe('Spain is not one of the powers of The Great Powers');
    expect(pickProblem(map, [uk], 1, uk)).toBe('United Kingdom is already taken');
    // France is next door to Germany; in 1914 that is allowed.
    expect(pickProblem(map, [idOf(map, 'Germany')], 1, fr)).toBeNull();

    const [first, second] = draftOrder(map) as [number, number];
    const wishes: number[][] = [[], [], [], []];
    wishes[first] = [uk];
    wishes[second] = [uk, fr];
    const drafted = assignStarts(map, wishes, 'draft');
    expect(drafted.starts[first]?.capital).toBe(uk);
    expect(drafted.starts[second]?.capital).toBe(fr);
    // With four at the table, the two who did not choose take the first powers still free.
    const powers = (map.scenario?.powers ?? []).map((p) => p.territory);
    for (const start of drafted.starts) expect(powers).toContain(start.capital);
    expect(new Set(drafted.starts.map((start) => start.capital)).size).toBe(4);
  });

  it('refuse a scenario the map does not have, or a table bigger than its powers', () => {
    expect(() => realMap('europe', 4, 's', '1066')).toThrow(/unknown scenario/);
    expect(() => realMap('tennessee', 4, 's', 'cities')).not.toThrow();
    // A free draft has none.
    expect(realMap('europe', 4, 's').scenario).toBeUndefined();
    expect(realMap('europe', 4, 's', null).scenario).toBeUndefined();
  });
});

describe('seats', () => {
  it('are the Electoral College on the United States, and at least one everywhere', () => {
    const us = realMap('us', 2, 'seats');
    const seat = (name: string) => us.seats?.[idOf(us, name)];
    expect(us.seats).toHaveLength(48);
    // The lower 48 hold 528 of the 538: all but Alaska, Hawaii and the District.
    expect(us.seats?.reduce((sum, n) => sum + n, 0)).toBe(528);
    expect(seat('California')).toBe(54);
    expect(seat('Tennessee')).toBe(11);
    expect(seat('Wyoming')).toBe(3);
    for (const info of REAL_MAPS) {
      const map = realMap(info.id, info.minPlayers, 'seats');
      expect(map.seats).toHaveLength(info.territories);
      expect(map.seats?.every((n) => Number.isInteger(n) && n >= 1)).toBe(true);
      // Every name in the table is a place on the map: more than one place sends more than one.
      expect(map.seats?.filter((n) => n > 1).length).toBeGreaterThan(10);
    }
    const tn = realMap('tennessee', 4, 'seats');
    expect(tn.seats?.[idOf(tn, 'Shelby')]).toBeGreaterThan(tn.seats?.[idOf(tn, 'Davidson')] ?? 0);
  });

  it('are what a majority is counted in: the big states, not the most states', () => {
    const map = realMap('us', 2, 'majority');
    // The bar for a win varies with the table; pin it so the arithmetic below is the test.
    const rules = { ...rulesFor(2), dominationShare: 0.55 };
    const state = createInitialState(map, rules);
    state.owner.fill(1);
    state.armies.fill(1);
    // Slot 0 holds eleven places, slot 1 thirty-seven; but the eleven are the big ones.
    const big = [
      'California',
      'Texas',
      'Florida',
      'New York',
      'Illinois',
      'Pennsylvania',
      'Ohio',
      'Georgia',
      'North Carolina',
      'Michigan',
      'New Jersey',
    ];
    for (const name of big) state.owner[idOf(map, name)] = 0;
    state.capital = [idOf(map, 'California'), idOf(map, 'Wyoming')];
    expect(seatsStanding(state, map)).toBe(528);
    expect(seatsHeld(state, map, 0)).toBe(268);
    expect(seatsHeld(state, map, 1)).toBe(260);
    // Fewer than a quarter of the places, more than half of the seats: slot 0 ranks first.
    expect(rankPlayers(state, map)[0]).toBe(0);
    // Not yet the 55% a win takes; one more big state and it is.
    expect(checkVictory(state, map, rules)).toBeNull();
    state.owner[idOf(map, 'Virginia')] = 0;
    state.owner[idOf(map, 'Washington')] = 0;
    const won = checkVictory(state, map, rules);
    expect(won?.kind).toBe('domination');
    expect(won?.winners).toEqual([0]);
    expect(won?.detail).toMatch(/a majority: 5\d% of the seats/);
  });

  it('count one a territory on a map with none, exactly as before', () => {
    const map = realMap('us', 2, 'plain');
    const { seats: _none, ...plain } = map;
    const state = createInitialState(plain, rulesFor(2));
    expect(seatsStanding(state, plain)).toBe(48);
    expect(seatsHeld(state, plain, 0)).toBe(1 + (plain.starts[0]?.extra.length ?? 0));
    // The sea takes a place and its seats with it.
    const sunk = createInitialState(map, rulesFor(2));
    sunk.collapsed[idOf(map, 'California')] = true;
    expect(seatsStanding(sunk, map)).toBe(528 - 54);
  });
});

describe('rivers and mountains', () => {
  it('run along the borders they really follow', () => {
    const us = realMap('us', 2, 'barriers');
    const between = (map: typeof us, one: string, other: string) =>
      map.edges.find(
        (e) => [e.a, e.b].includes(idOf(map, one)) && [e.a, e.b].includes(idOf(map, other)),
      )?.barrier;
    expect(between(us, 'Arkansas', 'Tennessee')).toBe('river');
    expect(between(us, 'North Carolina', 'Tennessee')).toBe('mountain');
    expect(between(us, 'Kansas', 'Nebraska')).toBeUndefined();
    const europe = realMap('europe', 2, 'barriers');
    expect(between(europe, 'France', 'Spain')).toBe('mountain');
    expect(between(europe, 'France', 'Germany')).toBe('river');
    // A sea lane is never one.
    expect(europe.edges.filter((e) => e.kind === 'sea' && e.barrier !== undefined)).toEqual([]);
    for (const info of REAL_MAPS) {
      const map = realMap(info.id, info.minPlayers, 'barriers');
      expect(map.edges.some((e) => e.barrier !== undefined)).toBe(true);
    }
  });

  it('cost an attacker a quarter of what crosses, and a defender nothing', () => {
    const map = realMap('us', 2, 'barrier-fight');
    const rules = rulesFor(2);
    const [tn, ar, ky] = ['Tennessee', 'Arkansas', 'Kentucky'].map((n) => idOf(map, n)) as [
      number,
      number,
      number,
    ];
    // The same attack, eight armies on four, once across the Mississippi and once not.
    const fight = (from: number) => {
      const state = createInitialState(map, rules);
      state.owner.fill(null);
      state.armies.fill(0);
      state.owner[from] = 0;
      state.armies[from] = 9;
      state.owner[tn] = 1;
      state.armies[tn] = 4;
      state.capital = [from, tn];
      const orders = [
        { ...emptyOrders(0), units: [{ kind: 'MOVE' as const, from, to: tn, count: 8 }] },
        emptyOrders(1),
      ];
      const { report } = resolveTurn(state, orders, { seed: 'barrier-fight', map, rules });
      const battle = report.battles.find((b) => b.territory === tn);
      return battle?.sides.find((side) => side.slot === 0)?.effective;
    };
    expect(fight(ky)).toBe(8);
    expect(fight(ar)).toBe(6);
  });
});

describe('cities', () => {
  it('stand where they really are, about a quarter of each map', () => {
    for (const info of REAL_MAPS) {
      const map = realMap(info.id, info.minPlayers, 'cities');
      const cities = map.cities ?? [];
      expect(cities.length).toBeGreaterThanOrEqual(10);
      expect(cities.length).toBeLessThanOrEqual(info.territories / 3);
      expect(new Set(cities.map((c) => c.territory)).size).toBe(cities.length);
    }
    const us = realMap('us', 4, 'cities');
    expect(us.cities?.find((c) => c.name === 'Nashville')?.territory).toBe(idOf(us, 'Tennessee'));
    const tn = realMap('tennessee', 4, 'cities');
    expect(tn.cities?.find((c) => c.name === 'Nashville')?.territory).toBe(idOf(tn, 'Davidson'));
    const europe = realMap('europe', 4, 'cities');
    expect(europe.cities?.find((c) => c.name === 'Paris')?.territory).toBe(idOf(europe, 'France'));
  });

  it('pay whoever holds them, cost more to take, and pay nobody once they are gone', () => {
    const map = realMap('us', 2, 'city-income');
    const rules = rulesFor(2);
    const state = createInitialState(map, rules);
    const city = (map.cities ?? []).find((c) => state.owner[c.territory] === null);
    if (city === undefined) throw new Error('every city is a start');
    // A neutral city is garrisoned one stronger than the land around it would be.
    const plain = { ...map, cities: [] };
    const without = assignStarts(
      plain,
      map.starts.map((s) => s.capital),
      'city-income',
    );
    expect(map.neutralGarrisons[city.territory]).toBe(
      (without.neutralGarrisons[city.territory] as number) + 1,
    );

    const before = computeIncome(state, map, 0, rules);
    expect(cityIncomeFor(state, map, 0)).toBe(
      (map.cities ?? []).filter((c) => state.owner[c.territory] === 0).length,
    );
    state.owner[city.territory] = 0;
    expect(computeIncome(state, map, 0, rules)).toBeGreaterThanOrEqual(before + 1);
    expect(cityIncomeFor(state, map, 1)).toBe(
      (map.cities ?? []).filter((c) => state.owner[c.territory] === 1).length,
    );
    const held = cityIncomeFor(state, map, 0);
    state.collapsed[city.territory] = true;
    expect(cityIncomeFor(state, map, 0)).toBe(held - 1);
    // A made-up world has none, and nothing changes there.
    expect(cityIncomeFor(state, { ...map, cities: [] }, 0)).toBe(0);
  });
});

describe('picking where you start', () => {
  const map = realMap('us', 4, 'picks');
  const [tn, ky, ca, me] = ['Tennessee', 'Kentucky', 'California', 'Maine'].map((n) =>
    idOf(map, n),
  ) as [number, number, number, number];

  it('gives each seat the place it picked, and places the rest far from them', () => {
    const drafted = assignStarts(map, [tn, null, ca, null], 'picks');
    expect(drafted.starts[0]?.capital).toBe(tn);
    expect(drafted.starts[2]?.capital).toBe(ca);
    const others = [drafted.starts[1]?.capital, drafted.starts[3]?.capital] as number[];
    for (const placed of others) {
      for (const picked of [tn, ca]) {
        expect(bfsDistances(drafted.adjacency, picked)[placed]).toBeGreaterThanOrEqual(2);
      }
    }
    // Garrisons are worked out again around the new starts.
    expect(drafted.neutralGarrisons[tn]).toBeUndefined();
    expect(drafted.neutralGarrisons[ca]).toBeUndefined();
    // The map it was made from is untouched: a lobby can be drafted more than once.
    expect(map.starts).not.toEqual(drafted.starts);
  });

  it('says why a pick is not allowed: taken, or next door to another start', () => {
    expect(pickProblem(map, [tn, null], 1, tn)).toBe('Tennessee is already taken');
    expect(pickProblem(map, [tn, null], 1, ky)).toBe('Kentucky is right next to Tennessee');
    expect(pickProblem(map, [tn, null], 1, me)).toBeNull();
    expect(pickProblem(map, [tn, null], 1, 999)).toMatch(/not a place/);
    // Moving your own pick is never blocked by where you were.
    expect(pickProblem(map, [tn, null], 0, ky)).toBeNull();
  });

  it('never refuses a wish outright: the game still starts, with four different capitals', () => {
    const drafted = assignStarts(map, [tn, ky, tn, 999], 'picks');
    const capitals = drafted.starts.map((s2) => s2.capital);
    expect(new Set(capitals).size).toBe(4);
    // Only one of the two who asked for Tennessee has it, and nobody is on a place that
    // is not on the map.
    expect(capitals.filter((c) => c === tn)).toHaveLength(1);
    expect(capitals).not.toContain(999);
  });

  it('serves seats in the draft order, each its best place still allowed', () => {
    const order = draftOrder(map);
    expect([...order].sort()).toEqual([0, 1, 2, 3]);
    expect(draftOrder(map)).toEqual(order);
    const [first, second] = order as [number, number];
    // Both want Tennessee most. Whoever is earlier gets it; the other gets their second.
    const wishes: number[][] = [[], [], [], []];
    wishes[first] = [tn, ca];
    wishes[second] = [tn, ky, me];
    const drafted = assignStarts(map, wishes, 'picks');
    expect(drafted.starts[first]?.capital).toBe(tn);
    // Kentucky is next door to Tennessee, so their second is out too: Maine it is.
    expect(drafted.starts[second]?.capital).toBe(me);
  });

  it('places a seat whose whole list is gone, like one that never picked', () => {
    const order = draftOrder(map);
    const [first, second] = order as [number, number];
    const wishes: number[][] = [[], [], [], []];
    wishes[first] = [tn];
    wishes[second] = [tn, ky];
    const drafted = assignStarts(map, wishes, 'picks');
    const placed = drafted.starts[second]?.capital as number;
    expect([tn, ky]).not.toContain(placed);
    expect(new Set(drafted.starts.map((s2) => s2.capital)).size).toBe(4);
  });

  it('is the same every time for the same seed', () => {
    expect(assignStarts(map, [tn], 'again').starts).toEqual(
      assignStarts(map, [tn], 'again').starts,
    );
  });
});
