import { HIDDEN_ARMIES } from '@www/engine';
import type { GameState, GeneratedMap, TerritoryId } from '@www/engine';

interface Props {
  map: GeneratedMap;
  state: GameState;
  /** Seat names, by slot. */
  names: readonly string[];
  /** The place being looked at. */
  at: TerritoryId | null;
}

/** What `at` borders that the storm has not taken, split into land and sea. */
export function connections(
  map: GeneratedMap,
  state: GameState,
  at: TerritoryId,
): { land: string[]; sea: string[] } {
  const land: string[] = [];
  const sea: string[] = [];
  for (const edge of map.edges) {
    if (edge.a !== at && edge.b !== at) continue;
    const other = edge.a === at ? edge.b : edge.a;
    if (state.collapsed[other]) continue;
    (edge.kind === 'sea' ? sea : land).push(map.territories[other]?.name ?? `#${other}`);
  }
  return { land: land.sort(), sea: sea.sort() };
}

/** Under the map: the place being looked at, who holds it, and where it leads. */
export function LookNote({ map, state, names, at }: Props) {
  if (at === null || state.collapsed[at]) return null;
  const place = map.territories[at];
  if (place === undefined) return null;
  const owner = state.owner[at];
  const armies = state.armies[at];
  const { land, sea } = connections(map, state, at);
  return (
    <p className="hint look-note" role="status">
      <strong>{place.name}</strong> — {owner === null ? 'neutral' : (names[owner] ?? 'a player')},{' '}
      {armies === HIDDEN_ARMIES
        ? 'armies unknown'
        : `${armies} ${armies === 1 ? 'army' : 'armies'}`}
      . {land.length > 0 ? `Borders ${land.join(', ')}.` : 'No land border left.'}{' '}
      {sea.length > 0 ? `By sea: ${sea.join(', ')}.` : 'No sea lane.'}
      {land.length + sea.length === 0 ? ' Nothing can reach it and nothing can leave.' : ''} Click
      it again to stop looking.
    </p>
  );
}
