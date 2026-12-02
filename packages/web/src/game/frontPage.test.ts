import { describe, expect, it } from 'vitest';
import { realMap } from '@www/engine';
import type { BattleReport, GameResult, PactResult, TurnReport, WorldEvent } from '@www/engine';

import { frontPage, list } from './frontPage.js';

const map = realMap('us', 4, 'paper');
const id = (name: string) => map.territories.find((t) => t.name === name)?.id as number;
const NAMES = ['Alice', 'Bob', 'Carol', 'Dan'];
const seat = (slot: number | null) => (slot === null ? 'nobody' : (NAMES[slot] as string));

const report = (over: Partial<TurnReport> = {}): TurnReport => ({
  turn: 3,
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
const pact = (over: Partial<PactResult>): PactResult => ({
  slot: 0,
  pledged: 1,
  outcome: 'concord',
  multiplier: 100,
  streak: 1,
  partner: 1,
  ...over,
});
const battle = (
  territory: string,
  winner: number,
  over: Partial<BattleReport> = {},
): BattleReport => ({
  territory: id(territory),
  sides: [],
  winner,
  casualties: 0,
  previousOwner: null,
  captured: true,
  salience: 1,
  ...over,
});
const page = (r: TurnReport) => frontPage(r, map, seat);
/** The same map without its id: what a made-up world looks like to the paper. */
const { mapId: _real, catastrophe: _disaster, seats: _seats, ...madeUp } = map;

describe('the front page', () => {
  it('is named for the map', () => {
    expect(page(report()).paper).toBe('The National Dispatch');
    expect(frontPage(report(), realMap('tennessee', 4, 'p'), seat).paper).toBe(
      'The Tennessee Banner',
    );
    expect(frontPage(report(), madeUp, seat).paper).toBe('The World Herald');
  });

  it('leads with a betrayal over anything else that happened that turn', () => {
    const p = page(
      report({
        pacts: [pact({ slot: 1, partner: 0, outcome: 'betrayal' })],
        battles: [battle('Ohio', 2), battle('Iowa', 2), battle('Utah', 2)],
        world: [{ kind: 'eliminated', slot: 3 }],
      }),
    );
    expect(p.headline).toBe('Bob betrays Alice');
    expect(p.lead).toBe(1);
    expect(p.politics).toContain('Bob betrayed Alice.');
    // The rest of the turn is still on the page, under its section.
    expect(p.front).toContain('Carol took Ohio, Iowa and Utah.');
    expect(p.front).toContain('Dan was driven from the map.');
  });

  it('leads with the end of the game when it ended', () => {
    const result: GameResult = {
      kind: 'domination',
      winners: [2],
      standings: [2, 0, 1, 3],
      detail: 'Holds two thirds of the map',
    };
    const p = page(report({ result, pacts: [pact({ outcome: 'betrayal' })] }));
    // On a real map a win by share is a majority of seats, and a shared one is a government.
    expect(p.headline).toBe('Carol wins a majority');
    expect(p.deck).toBe('Holds two thirds of the map');
    expect(page(report({ result: { ...result, winners: [0, 1] } })).headline).toBe(
      'Alice and Bob form a government',
    );
  });

  it('then an elimination, then a fallen capital, then whoever took the most ground', () => {
    const fell: WorldEvent = {
      kind: 'capital_fell',
      slot: 0,
      from: id('Tennessee'),
      to: id('Ohio'),
    };
    const out = page(report({ world: [{ kind: 'eliminated', slot: 3 }, fell] }));
    expect(out.headline).toBe('Dan is finished');

    const capital = page(
      report({ world: [fell], battles: [battle('Tennessee', 1, { previousOwner: 0 })] }),
    );
    expect(capital.headline).toBe('Tennessee falls');
    expect(capital.deck).toBe('Alice’s capital is taken by Bob; the government flees to Ohio.');
    expect(capital.lead).toBe(1);

    const sweep = page(
      report({
        battles: [
          battle('Ohio', 1),
          battle('Iowa', 2),
          battle('Utah', 2),
          battle('Maine', 2),
          battle('Texas', 0, { captured: false }),
        ],
      }),
    );
    expect(sweep.headline).toBe('Carol takes three in a turn');
    expect(sweep.front).toContain('Alice held Texas against attack.');
    expect(sweep.changed).toHaveLength(4);

    expect(page(report({ battles: [battle('Ohio', 1)] })).headline).toBe('Bob takes Ohio');
  });

  it('falls back to the storm, a long peace, and at last a quiet turn', () => {
    const storm = page(
      report({
        world: [
          { kind: 'storm', wave: 0, territories: [id('Maine'), id('Florida')], armiesLost: 3 },
        ],
      }),
    );
    // On a real map what took them has a name; on a made-up world it is still the storm.
    const name = map.catastrophe?.name ?? '';
    expect(storm.headline).toBe(`2 places are lost to ${name.replace(/^The /, 'the ')}`);
    expect(storm.weather[0]).toBe(`${name} swallowed Maine and Florida, and 3 armies with them.`);
    const old = frontPage(
      report({
        world: [{ kind: 'storm', wave: 0, territories: [id('Maine')], armiesLost: 0 }],
      }),
      madeUp,
      seat,
    );
    expect(old.headline).toBe('One place is lost to the storm');
    expect(old.weather[0]).toBe('The storm swallowed Maine.');

    expect(page(report({ pacts: [pact({ streak: 4 })] })).headline).toBe(
      'Alice and Bob: four turns of peace',
    );
    const quiet = page(report({ quietMoves: 5 }));
    expect(quiet.headline).toBe('A quiet turn');
    expect(quiet.deck).toBe('5 armies moved and nobody fought.');
  });

  it('says each pact once, not once from each side', () => {
    const p = page(
      report({
        pacts: [
          pact({ slot: 0, partner: 1, streak: 2 }),
          pact({ slot: 1, partner: 0, streak: 2 }),
          pact({ slot: 2, pledged: 0, partner: null, outcome: 'spurned' }),
        ],
      }),
    );
    expect(p.politics).toEqual([
      'Alice and Bob kept faith, two turns running.',
      'Carol backed Alice, who looked elsewhere.',
    ]);
  });

  it('joins names the way a sentence does', () => {
    expect(list(['A'])).toBe('A');
    expect(list(['A', 'B'])).toBe('A and B');
    expect(list(['A', 'B', 'C'])).toBe('A, B and C');
  });
});
