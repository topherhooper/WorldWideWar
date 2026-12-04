import { describe, expect, it } from 'vitest';

import { mapClick, type MapClickInput } from './mapClick.js';

const click = (over: Partial<MapClickInput>) =>
  mapClick({
    tid: 5,
    canOrder: true,
    mine: false,
    mode: 'move',
    selected: null,
    looking: null,
    reach: [],
    ...over,
  });

describe('mapClick', () => {
  it('looks at a place that is not yours, and writes no order', () => {
    expect(click({})).toEqual({ kind: 'look', at: 5 });
    expect(click({ mode: 'deploy' })).toEqual({ kind: 'look', at: 5 });
  });

  it('stops looking on a second click of the same place', () => {
    expect(click({ looking: 5 })).toEqual({ kind: 'look', at: null });
  });

  it('moves the look to a neighbour of the place being looked at', () => {
    expect(click({ tid: 6, looking: 5 })).toEqual({ kind: 'look', at: 6 });
  });

  it('lets a spectator or a locked-in player look, even at a place of their own', () => {
    expect(click({ canOrder: false })).toEqual({ kind: 'look', at: 5 });
    expect(click({ canOrder: false, mine: true })).toEqual({ kind: 'look', at: 5 });
    expect(click({ canOrder: false, selected: 4, reach: [5] })).toEqual({ kind: 'look', at: 5 });
  });

  it('still attacks a neighbour that is not yours once a source is picked', () => {
    expect(click({ selected: 4, reach: [5] })).toEqual({ kind: 'move', from: 4, to: 5 });
  });

  it('looks at a place that is not yours and out of reach of the source', () => {
    expect(click({ selected: 4, reach: [3] })).toEqual({ kind: 'look', at: 5 });
  });

  it('keeps the old clicks on your own places', () => {
    expect(click({ mine: true, mode: 'deploy' })).toEqual({ kind: 'deploy', to: 5 });
    expect(click({ mine: true })).toEqual({ kind: 'source', at: 5 });
    expect(click({ mine: true, selected: 5 })).toEqual({ kind: 'source', at: null });
    expect(click({ mine: true, selected: 4, reach: [5] })).toEqual({
      kind: 'move',
      from: 4,
      to: 5,
    });
    expect(click({ mine: true, selected: 4, reach: [3] })).toEqual({ kind: 'source', at: 5 });
  });
});
