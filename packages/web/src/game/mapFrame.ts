import { useEffect, useRef, type RefObject } from 'react';
import type { GeneratedMap } from '@www/engine';

/**
 * How a map sits in its drawing. A made-up world is a circle and every size in the renderer
 * was tuned for it. A real map is as wide and as tall as the place is, and its territories
 * are whatever size they are: Tennessee is four and a half times wider than tall and has 95
 * counties across it. So text and line weights are scaled to the size of a typical territory
 * (`unit`, `k`), and a very wide map is drawn tall enough to read and scrolled sideways.
 */
export interface MapFrame {
  viewBox: string;
  /** What sizes are multiples of: the world radius, shrunk for small territories. */
  unit: number;
  /** Line weights are multiplied by this; 1 on a made-up world. */
  k: number;
  /** Too wide to fit a phone at a readable size: draw it tall and scroll it. */
  wide: boolean;
  /**
   * The wrapper's class: a real map can be dragged sideways where the screen is too narrow
   * to show it at a size a thumb can hit. Undefined on a made-up world, which always fits.
   */
  scroll: string | undefined;
  /** How much heavier the seams between regions are drawn; 1 on a made-up world. */
  seam: number;
  /** Territories too small to carry their name: Rhode Island, Luxembourg. */
  tiny: ReadonlySet<number>;
}

/** The side of a square as big as a typical territory on the made-up worlds. */
const TUNED_FOR = 3200;

function area(polygon: readonly [number, number][]): number {
  let twice = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i] as [number, number];
    const [bx, by] = polygon[(i + 1) % polygon.length] as [number, number];
    twice += ax * by - bx * ay;
  }
  return Math.abs(twice) / 2;
}

export function mapFrame(map: GeneratedMap): MapFrame {
  if (map.box === undefined) {
    const r = map.radius * 1.04;
    return {
      viewBox: `${-r} ${-r} ${2 * r} ${2 * r}`,
      unit: map.radius,
      k: 1,
      wide: false,
      scroll: undefined,
      seam: 1,
      tiny: new Set(),
    };
  }
  const [x0, y0, x1, y1] = map.box;
  const pad = Math.max(x1 - x0, y1 - y0) * 0.03;
  const side = map.territories.map((t) => Math.sqrt(area(t.polygon)));
  const sides = [...side].sort((a, b) => a - b);
  const typical = sides[Math.floor(sides.length / 2)] ?? TUNED_FOR;
  const wide = (x1 - x0) / (y1 - y0) > 2.2;
  // The world has as many places as Tennessee in a sheet that is not long and thin, so it is
  // drawn wider than the page and dragged, with its marks a little bigger for their ground.
  const dense = !wide && map.territories.length > 70;
  const k = Math.min(1, Math.max(0.18, typical / TUNED_FOR)) * (dense ? 1.25 : 1);
  const letter = map.radius * k * 1.42 * 0.03 * 0.56;
  return {
    viewBox: `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`,
    // A real map has more places in the same width than a made-up world, so its text is a
    // bigger share of a territory than theirs: sized to be read, not to match.
    unit: map.radius * k * 1.42,
    k,
    scroll: wide ? 'map-scroll' : dense ? 'map-pan map-dense' : 'map-pan',
    seam: 2.4,
    tiny: new Set(
      map.territories
        .filter(
          (t) =>
            (side[t.id] ?? 0) < typical * 0.55 ||
            // Where places are packed, a name is shown only where it has room.
            (dense && t.name.length * letter > (side[t.id] ?? 0) * 1.7),
        )
        .map((t) => t.id),
    ),
    wide,
  };
}

/**
 * A city, drawn: a little skyline in gold, one unit tall, standing on the point it is given.
 * Used on the board and on the lobby map, so a city looks the same wherever it is seen.
 */
export const CITY_MARK =
  'M-0.9 0V-0.55H-0.5V-0.95H-0.1V-0.4H0.2V-1.25L0.45 -1.5L0.7 -1.25V-0.7H0.95V0z';

/** A territory's outline and any other pieces of it, as SVG point lists. */
export function outlines(t: {
  polygon: readonly [number, number][];
  more?: readonly (readonly [number, number][])[];
}): string[] {
  return [t.polygon, ...(t.more ?? [])].map((ring) => ring.map(([x, y]) => `${x},${y}`).join(' '));
}

/**
 * A map that is dragged sideways on a phone opens on what matters, not on its left edge:
 * `x` is a point in map units (your capital, where the catastrophe begins) and the box is
 * scrolled to put it in the middle. It does this once per map, so it never fights a drag.
 */
export function useOpenOn(frame: MapFrame, x: number | null): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement | null>(null);
  const [left, , width] = frame.viewBox.split(' ').map(Number) as [number, number, number];
  const at = x === null ? 0.5 : (x - left) / width;
  const done = useRef<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (el === null || done.current === frame.viewBox || el.scrollWidth <= el.clientWidth) return;
    done.current = frame.viewBox;
    el.scrollLeft = at * el.scrollWidth - el.clientWidth / 2;
  }, [frame.viewBox, at]);
  return box;
}
