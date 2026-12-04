import { describe, expect, it } from 'vitest';
import { emptyOrders } from '@www/engine';

import { hasOrder, withMove } from './draft.js';

describe('withMove', () => {
  it('replaces the order a place already had instead of adding a second', () => {
    let draft = emptyOrders(0);
    draft = withMove(draft, 4, 5, 3);
    draft = withMove(draft, 7, 8, 2);
    draft = withMove(draft, 4, 6, 1);
    expect(draft.units).toEqual([
      { kind: 'MOVE', from: 7, to: 8, count: 2 },
      { kind: 'MOVE', from: 4, to: 6, count: 1 },
    ]);
    expect(hasOrder(draft, 4)).toBe(true);
    expect(hasOrder(draft, 5)).toBe(false);
  });
});
