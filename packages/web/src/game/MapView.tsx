import { useMemo } from 'react';
import { HIDDEN_ARMIES, waveCollapsingOn } from '@www/engine';
import type { GameState, GeneratedMap, RuleConfig, TerritoryId } from '@www/engine';

import { playerColor } from '../format.js';
import { Barriers } from './Barriers.js';
import { CITY_MARK, mapFrame, outlines, useOpenOn } from './mapFrame.js';

interface Props {
  map: GeneratedMap;
  state: GameState;
  rules: RuleConfig;
  mySlot: number | null;
  /** The source of the move being written. */
  selected: TerritoryId | null;
  /** A place being looked at for what it borders; lit the same way, and no order comes of it. */
  looking: TerritoryId | null;
  mode: 'deploy' | 'move';
  onTerritoryClick: (id: TerritoryId) => void;
}

const NEUTRAL = '#8a8578';
/** Water: ground the storm has already taken. Still drawn, still shaped, no longer land. */
const COLLAPSED = '#8fbfca';
/** The line between two territories, and under the seams: the site's dark ink. */
const INK = '#2a1c3d';

type Segment = [number, number, number, number];

/**
 * Polygon segments shared by two territories, with both owners. Voronoi
 * neighbours share their vertices exactly (both rounded from the same points),
 * so matching segment endpoints is reliable.
 */
function sharedSegments(map: GeneratedMap): { seg: Segment; a: number; b: number }[] {
  const firstOwner = new Map<string, number>();
  const out: { seg: Segment; a: number; b: number }[] = [];
  for (const t of map.territories) {
    for (let i = 0; i < t.polygon.length; i++) {
      const [ax, ay] = t.polygon[i];
      const [bx, by] = t.polygon[(i + 1) % t.polygon.length];
      if (ax === bx && ay === by) continue; // closed-ring duplicate point
      const key =
        ax < bx || (ax === bx && ay < by) ? `${ax},${ay},${bx},${by}` : `${bx},${by},${ax},${ay}`;
      const other = firstOwner.get(key);
      if (other === undefined) {
        firstOwner.set(key, t.id);
      } else {
        out.push({ seg: [ax, ay, bx, by], a: other, b: t.id });
      }
    }
  }
  return out;
}

/** Segments where two different regions meet. */
function regionBorders(map: GeneratedMap): Segment[] {
  return sharedSegments(map)
    .filter(({ a, b }) => map.territories[a].regionId !== map.territories[b].regionId)
    .map(({ seg }) => seg);
}

/**
 * Segments where two territories touch on the drawing but are not connected in
 * the game graph — the generator thins Voronoi adjacency to carve chokepoints.
 * Without marking these, a refused move along a shared border looks like a bug.
 */
function impassableBorders(map: GeneratedMap): Segment[] {
  return sharedSegments(map)
    .filter(({ a, b }) => !map.adjacency[a]?.includes(b))
    .map(({ seg }) => seg);
}

function polygonArea(polygon: readonly [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[(i + 1) % polygon.length];
    sum += ax * by - bx * ay;
  }
  return Math.abs(sum) / 2;
}

/**
 * One anchor per region: the centroid of its largest *living* territory.
 *
 * A region the storm has entirely consumed pays nobody (`regionBonusFor` in
 * income.ts), so it gets no label at all — printing "DALAI WASTES +2" across a
 * field of ash advertises a bonus that cannot be collected.
 */
function regionAnchors(
  map: GeneratedMap,
  collapsed: readonly boolean[],
): { id: number; x: number; y: number }[] {
  const out: { id: number; x: number; y: number }[] = [];
  for (const region of map.regions) {
    let best = -1;
    let bestArea = -1;
    for (const id of region.territoryIds) {
      if (collapsed[id]) continue;
      const area = polygonArea(map.territories[id].polygon);
      if (area > bestArea) {
        bestArea = area;
        best = id;
      }
    }
    if (best < 0) continue;
    const [x, y] = map.territories[best].centroid;
    out.push({ id: region.id, x, y });
  }
  return out;
}

/** A sea-lane path bowed sideways, so it reads as a route rather than a border. */
function lanePath(map: GeneratedMap, a: TerritoryId, b: TerritoryId): string {
  const [ax, ay] = map.territories[a].centroid;
  const [bx, by] = map.territories[b].centroid;
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const bow = 0.16 * len + map.radius * 0.05;
  return `M ${ax} ${ay} Q ${mx - (dy / len) * bow} ${my + (dx / len) * bow} ${bx} ${by}`;
}

/**
 * Territories the storm takes when the orders now being written resolve.
 *
 * Deliberately not `warnedTerritories`, and not the `storm_warning` event: both
 * are phrased from the resolver's point of view, one turn further on. What a
 * player needs while writing orders for turn T is the wave that dies during
 * T's resolution, which is exactly `waveCollapsingOn(T)`.
 */
function doomedNow(map: GeneratedMap, state: GameState, rules: RuleConfig): Set<TerritoryId> {
  const wave = waveCollapsingOn(state.turn, rules);
  if (wave === null || wave >= map.collapseWaves.length) return new Set();
  return new Set(map.collapseWaves[wave].filter((id) => !state.collapsed[id]));
}

export function MapView({
  map,
  state,
  rules,
  mySlot,
  selected,
  looking,
  mode,
  onTerritoryClick,
}: Props) {
  // Whichever place is picked, to move from or only to look at: its borders are what is lit.
  const focus = selected ?? looking;
  const focused = (mode === 'move' && selected !== null) || looking !== null;
  // A real map is not the round world these sizes were tuned for: see mapFrame.
  const frame = useMemo(() => mapFrame(map), [map]);
  const { unit, k, seam } = frame;
  // On a phone the map opens on your own capital.
  const home = mySlot === null ? null : (state.capital[mySlot] ?? null);
  const box = useOpenOn(frame, home === null ? null : (map.territories[home]?.centroid[0] ?? null));
  const armyFont = unit * 0.05;
  const nameFont = unit * 0.026;
  const regionFont = unit * 0.03;
  const targets = focus === null ? new Set<number>() : new Set(map.adjacency[focus]);
  const capitals = new Set(state.capital.filter((c): c is TerritoryId => c !== null));
  const borders = useMemo(() => regionBorders(map), [map]);
  const walls = useMemo(() => impassableBorders(map), [map]);
  const anchors = useMemo(() => regionAnchors(map, state.collapsed), [map, state.collapsed]);
  const seaLanes = useMemo(() => map.edges.filter((e) => e.kind === 'sea'), [map]);
  const doomed = useMemo(() => doomedNow(map, state, rules), [map, state, rules]);
  const hatchStep = unit * 0.018;
  const ports = useMemo(() => new Set(seaLanes.flatMap((e) => [e.a, e.b])), [seaLanes]);
  // Routes are drawn only for the picked port — always-on lanes crossing the
  // whole map read as noise, not adjacency.
  const activeLanes = focus === null ? [] : seaLanes.filter((e) => e.a === focus || e.b === focus);
  // In move mode with nothing picked, light up the territories you can move from.
  const pickingSource = mode === 'move' && focus === null;

  return (
    <div className={frame.scroll} ref={box}>
      <svg className="map" viewBox={frame.viewBox} role="img" aria-label="world map">
        <defs>
          {/* The storm warning. A hatch rather than a fill, because fill is
            already spent on eight player colours plus neutral — laid over the
            territory, the owner still reads underneath it. */}
          <pattern
            id="storm-hatch"
            patternUnits="userSpaceOnUse"
            width={hatchStep}
            height={hatchStep}
            patternTransform="rotate(45)"
          >
            <rect width={hatchStep} height={hatchStep} fill={INK} fillOpacity={0.42} />
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={hatchStep}
              stroke="#f2e4d8"
              strokeOpacity={0.92}
              strokeWidth={hatchStep * 0.3}
            />
          </pattern>
        </defs>

        {map.territories.map((t) => {
          const owner = state.owner[t.id];
          const collapsed = state.collapsed[t.id];
          const fill = collapsed ? COLLAPSED : owner === null ? NEUTRAL : playerColor(owner);
          const isSelected = focus === t.id;
          const isTarget = targets.has(t.id) && !collapsed;
          const isSource =
            pickingSource && owner === mySlot && !collapsed && state.armies[t.id] > 0;
          // With a source picked, everything unreachable steps back so the
          // legal destinations are the only bright things on the map.
          const dimmed = focused && !isSelected && !isTarget && !collapsed;
          return (
            // A place can be more than one piece (Michigan); every piece is the same place.
            <g key={t.id}>
              {outlines(t).map((points, piece) => (
                <polygon
                  key={piece}
                  className={isTarget && !isSelected ? 'map-target' : undefined}
                  points={points}
                  fill={fill}
                  fillOpacity={
                    collapsed ? 0.9 : dimmed ? 0.3 : isTarget ? 1 : owner === mySlot ? 1 : 0.86
                  }
                  stroke={
                    isSelected || isTarget
                      ? '#ffffff'
                      : isSource
                        ? '#ffd77a'
                        : collapsed
                          ? '#a9d0d8'
                          : INK
                  }
                  strokeWidth={(isSelected ? 5 : isTarget ? 4.5 : isSource ? 2.5 : 1) * k}
                  strokeDasharray={isTarget && !isSelected ? `${8 * k} ${6 * k}` : undefined}
                  onClick={() => {
                    if (!collapsed) onTerritoryClick(t.id);
                  }}
                  style={{ cursor: collapsed ? 'default' : 'pointer' }}
                >
                  <title>
                    {t.name} — {map.regions[t.regionId]?.name ?? ''}
                  </title>
                </polygon>
              ))}
            </g>
          );
        })}

        {/* Region seams: a wide dark base under a bright cream core — bold
          enough to read as the map's first-order structure at a glance, over
          both bright ownership fills and the muted neutral tone. */}
        {borders.map(([ax, ay, bx, by], i) => (
          <g key={`b${i}`} pointerEvents="none">
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke={INK}
              strokeWidth={20 * k * seam}
              strokeLinecap="round"
            />
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke="#e8e6df"
              strokeOpacity={0.8}
              strokeWidth={6 * k * seam}
              strokeLinecap="round"
            />
          </g>
        ))}

        {/* Impassable ridges: shared borders the game graph does not cross. A
          beaded umber core over a dark base — clearly not the smooth light
          seam — says "terrain", not "boundary". Drawn after the seams so a
          border that is both reads as impassable first. */}
        {walls.map(([ax, ay, bx, by], i) => (
          <g key={`w${i}`} pointerEvents="none">
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke={INK}
              strokeWidth={10 * k}
              strokeLinecap="round"
            />
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke="#a07a4a"
              strokeOpacity={0.85}
              strokeWidth={3.5 * k}
              strokeLinecap="round"
              strokeDasharray={`${3 * k} ${7 * k}`}
            />
          </g>
        ))}

        <Barriers map={map} frame={frame} />

        {activeLanes.map((e, i) => (
          <path
            key={`s${i}`}
            d={lanePath(map, e.a, e.b)}
            fill="none"
            stroke="#1f5f9e"
            strokeOpacity={0.85}
            strokeWidth={unit * 0.008}
            strokeDasharray={`${16 * k} ${12 * k}`}
            pointerEvents="none"
          />
        ))}

        {/* Storm warning overlay: these tiles, and everything standing on them,
          are gone when the orders being written now resolve. */}
        {map.territories
          .filter((t) => doomed.has(t.id))
          .flatMap((t) =>
            outlines(t).map((points, piece) => (
              <polygon
                key={`d${t.id}-${piece}`}
                points={points}
                fill="url(#storm-hatch)"
                stroke="#ff6b3d"
                strokeWidth={3 * k}
                strokeOpacity={0.9}
                pointerEvents="none"
              />
            )),
          )}

        {map.territories.map((t) => {
          if (state.collapsed[t.id]) return null;
          const armies = state.armies[t.id];
          const dimmed = focused && t.id !== focus && !targets.has(t.id);
          return (
            <g key={`l${t.id}`} pointerEvents="none" opacity={dimmed ? 0.35 : 1}>
              {!frame.tiny.has(t.id) && (
                <text
                  x={t.centroid[0]}
                  y={t.centroid[1] - unit * 0.034}
                  className="map-name"
                  fontSize={nameFont}
                  textAnchor="middle"
                >
                  {t.name}
                </text>
              )}
              <text
                x={t.centroid[0]}
                y={t.centroid[1] + unit * 0.014}
                className="map-label"
                fontSize={armyFont}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {capitals.has(t.id) ? '★' : ''}
                {armies === HIDDEN_ARMIES ? '?' : armies}
                {ports.has(t.id) ? '⚓' : ''}
              </text>
            </g>
          );
        })}

        {/* Cities: a gold skyline and the city's name, under the armies. */}
        {(map.cities ?? []).map((city) => {
          const t = map.territories[city.territory];
          if (t === undefined || state.collapsed[city.territory]) return null;
          return (
            <g key={`city${city.territory}`} pointerEvents="none">
              <path
                transform={`translate(${t.centroid[0]} ${t.centroid[1] + unit * 0.085}) scale(${unit * 0.022})`}
                d={CITY_MARK}
                fill="#ffcf5c"
                stroke={INK}
                strokeWidth={0.16}
                strokeLinejoin="round"
              />
              <text
                x={t.centroid[0]}
                y={t.centroid[1] + unit * 0.108}
                className="map-city"
                fontSize={nameFont * 0.9}
                textAnchor="middle"
              >
                {city.name}
              </text>
            </g>
          );
        })}

        {anchors.map((a) => {
          const region = map.regions[a.id];
          return (
            <text
              key={`r${a.id}`}
              x={a.x}
              y={a.y - unit * 0.075}
              className="map-region-label"
              fontSize={regionFont}
              textAnchor="middle"
              pointerEvents="none"
            >
              {region.name.replace(/^The /, '')} +{region.bonus}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
