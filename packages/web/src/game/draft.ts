import type { OrderSet, TerritoryId } from '@www/engine';

/**
 * The draft with a move added. A place carries out one order a turn, and the engine drops a
 * second, so a new move out of a place takes the old order's spot instead of sitting beside
 * it and being thrown away at lock-in.
 */
export function withMove(
  draft: OrderSet,
  from: TerritoryId,
  to: TerritoryId,
  count: number,
): OrderSet {
  return {
    ...draft,
    units: [...draft.units.filter((unit) => unit.from !== from), { kind: 'MOVE', from, to, count }],
  };
}

/** Whether this place already has its order for the turn. */
export const hasOrder = (draft: OrderSet, from: TerritoryId): boolean =>
  draft.units.some((unit) => unit.from === from);
