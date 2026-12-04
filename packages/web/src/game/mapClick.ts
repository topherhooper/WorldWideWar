import type { TerritoryId } from '@www/engine';

/**
 * What one click on the map means.
 *
 * Two different things can be picked. A place of your own, in move mode, is the source of an
 * order: its lit neighbours are where the armies may go. Any other place is only looked at:
 * its neighbours and sea lanes light up the same way, and no order is written. Looking is
 * open to everyone, a spectator and a locked-in player included, because the map's borders
 * are not a secret.
 */
export type MapClick =
  | { kind: 'deploy'; to: TerritoryId }
  | { kind: 'source'; at: TerritoryId | null }
  | { kind: 'move'; from: TerritoryId; to: TerritoryId }
  | { kind: 'look'; at: TerritoryId | null };

export interface MapClickInput {
  /** The place clicked. */
  tid: TerritoryId;
  /** Whether this player can write orders right now. */
  canOrder: boolean;
  /** Whether the clicked place is theirs. */
  mine: boolean;
  mode: 'deploy' | 'move';
  /** The source of the move being written, if one is picked. */
  selected: TerritoryId | null;
  /** The place being looked at, if any. */
  looking: TerritoryId | null;
  /** What the selected source borders. */
  reach: readonly TerritoryId[];
}

export function mapClick(input: MapClickInput): MapClick {
  const { tid, canOrder, mine, mode, selected, looking, reach } = input;
  const look: MapClick = { kind: 'look', at: looking === tid ? null : tid };
  if (!canOrder || !mine) {
    // An order in the making still lands on a neighbour that is not yours: that is an attack.
    if (canOrder && mode === 'move' && selected !== null && reach.includes(tid)) {
      return { kind: 'move', from: selected, to: tid };
    }
    return look;
  }
  if (mode === 'deploy') return { kind: 'deploy', to: tid };
  if (selected === tid) return { kind: 'source', at: null };
  if (selected !== null && reach.includes(tid)) return { kind: 'move', from: selected, to: tid };
  return { kind: 'source', at: tid };
}
