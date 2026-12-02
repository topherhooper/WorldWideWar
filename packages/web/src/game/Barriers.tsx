import { useMemo } from 'react';
import type { GeneratedMap } from '@www/engine';

import type { MapFrame } from './mapFrame.js';

type Segment = [number, number, number, number];

/**
 * The stretches of border a river or a mountain range runs along. Two neighbours on a real map
 * share their border's points exactly, so a segment that appears in two outlines is theirs.
 */
function barrierSegments(map: GeneratedMap): { seg: Segment; kind: 'river' | 'mountain' }[] {
  const kinds = new Map<string, 'river' | 'mountain'>();
  for (const edge of map.edges) {
    if (edge.barrier !== undefined) kinds.set(`${edge.a}-${edge.b}`, edge.barrier);
  }
  if (kinds.size === 0) return [];
  const first = new Map<string, number>();
  const out: { seg: Segment; kind: 'river' | 'mountain' }[] = [];
  for (const t of map.territories) {
    for (const ring of [t.polygon, ...(t.more ?? [])]) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i] as [number, number];
        const [bx, by] = ring[(i + 1) % ring.length] as [number, number];
        const key =
          ax < bx || (ax === bx && ay < by) ? `${ax},${ay},${bx},${by}` : `${bx},${by},${ax},${ay}`;
        const other = first.get(key);
        if (other === undefined) {
          first.set(key, t.id);
          continue;
        }
        const kind = kinds.get(other < t.id ? `${other}-${t.id}` : `${t.id}-${other}`);
        if (kind !== undefined) out.push({ seg: [ax, ay, bx, by], kind });
      }
    }
  }
  return out;
}

/**
 * Rivers and mountain ranges, drawn along the borders they follow: a river is a blue line
 * with a light thread down it, a range is a row of little peaks. They are what an attack has
 * to cross, so they are drawn the same on the board and on the lobby map.
 */
export function Barriers({ map, frame }: { map: GeneratedMap; frame: MapFrame }) {
  const lines = useMemo(() => barrierSegments(map), [map]);
  if (lines.length === 0) return null;
  const peak = frame.unit * 0.02;
  return (
    <g pointerEvents="none" aria-hidden="true">
      {lines
        .filter((line) => line.kind === 'river')
        .map(({ seg: [ax, ay, bx, by] }, i) => (
          <g key={`r${i}`} strokeLinecap="round">
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke="#1f5f9e"
              strokeWidth={frame.unit * 0.012}
            />
            <line
              x1={ax}
              y1={ay}
              x2={bx}
              y2={by}
              stroke="#bfe3ff"
              strokeWidth={frame.unit * 0.004}
            />
          </g>
        ))}
      {lines
        .filter((line) => line.kind === 'mountain')
        .flatMap(({ seg: [ax, ay, bx, by] }, i) => {
          // Peaks at an even pace along the border, at least one to a stretch.
          const length = Math.hypot(bx - ax, by - ay);
          const count = Math.max(1, Math.round(length / (peak * 2.4)));
          return Array.from({ length: count }, (_, n) => {
            const f = (n + 0.5) / count;
            const x = ax + (bx - ax) * f;
            const y = ay + (by - ay) * f;
            return (
              <g key={`m${i}-${n}`} transform={`translate(${x} ${y}) scale(${peak})`}>
                <path
                  d="M-1.1 0.7L0 -1.1L1.1 0.7z"
                  fill="#7a5a3a"
                  stroke="#2a1c3d"
                  strokeWidth={0.14}
                  strokeLinejoin="round"
                />
                <path d="M-0.42 -0.42L0 -1.1L0.42 -0.42L0.15 -0.6L0 -0.4L-0.15 -0.6z" fill="#fff" />
              </g>
            );
          });
        })}
    </g>
  );
}
