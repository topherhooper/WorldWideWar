/**
 * Seats: what a territory is worth when the winner is counted.
 *
 * On a made-up world every territory counts once, so "holds 55% of the map" means land. A real
 * map has a parliament: California sends 54 and Wyoming 3, and a majority is a majority of
 * seats. Holding the Plains is not holding the country. These two functions are the whole of
 * that rule; victory.ts asks them instead of counting territories, and a map with no seats
 * answers exactly as before.
 */

import type { GameState, GeneratedMap, Slot } from './types.js';

/** The seats a slot holds: what it sends to the parliament of the land still standing. */
export function seatsHeld(state: GameState, map: GeneratedMap, slot: Slot): number {
  let held = 0;
  for (let id = 0; id < state.owner.length; id++) {
    if (state.owner[id] === slot && !state.collapsed[id]) held += map.seats?.[id] ?? 1;
  }
  return held;
}

/** Every seat still standing: the size of the house a majority is counted in. */
export function seatsStanding(state: GameState, map: GeneratedMap): number {
  let standing = 0;
  for (let id = 0; id < state.collapsed.length; id++) {
    if (!state.collapsed[id]) standing += map.seats?.[id] ?? 1;
  }
  return standing;
}
