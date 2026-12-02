import { useMemo } from 'react';
import { seatsHeld, seatsStanding } from '@www/engine';
import type { GameState, GeneratedMap, RuleConfig } from '@www/engine';

import { playerColor } from '../format.js';

/** As many dots as read well on a phone; a bigger house is drawn with each dot worth more. */
const MAX_DOTS = 110;
const ROWS = 5;
const UNHELD = '#cfc9bb';

/** Hands out `dots` in proportion to `seats`, so the parts add up to the whole exactly. */
function apportion(seats: readonly number[], dots: number): number[] {
  const total = seats.reduce((sum, n) => sum + n, 0);
  if (total === 0) return seats.map(() => 0);
  const exact = seats.map((n) => (n * dots) / total);
  const out = exact.map(Math.floor);
  let left = dots - out.reduce((sum, n) => sum + n, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    out[i] = (out[i] ?? 0) + 1;
    left--;
  }
  return out;
}

/**
 * The house: who holds how many seats, drawn as a parliament seen from above. On a real map
 * winning is a majority of seats, not of land, so this is the scoreboard. Players sit in
 * blocks from the left, biggest first; seats nobody holds are pale; the gold mark on the rim
 * is how far round a block has to reach to win alone. Two players in a pact are shown
 * together under it, because together is how most governments are formed.
 */
export function House({
  map,
  state,
  rules,
  names,
}: {
  map: GeneratedMap;
  state: GameState;
  rules: RuleConfig;
  names: string[];
}) {
  const standing = seatsStanding(state, map);
  const held = names.map((_, slot) =>
    state.status[slot] === 'active' ? seatsHeld(state, map, slot) : 0,
  );
  const order = names.map((_, slot) => slot).sort((a, b) => (held[b] ?? 0) - (held[a] ?? 0));

  const dots = useMemo(() => {
    const count = Math.min(MAX_DOTS, standing);
    // Seats in each row grow with its radius, so the rows are evenly packed.
    const radii = Array.from({ length: ROWS }, (_, r) => 0.46 + (r * 0.54) / (ROWS - 1));
    const perRow = apportion(radii, count);
    const points: { x: number; y: number; turn: number }[] = [];
    perRow.forEach((n, r) => {
      for (let i = 0; i < n; i++) {
        const turn = n === 1 ? 0.5 : i / (n - 1);
        const angle = Math.PI * (1 - turn);
        points.push({
          x: Math.cos(angle) * (radii[r] ?? 1),
          y: -Math.sin(angle) * (radii[r] ?? 1),
          turn,
        });
      }
    });
    // Sorted by how far round they are, so each player's seats form a wedge.
    return points.sort((a, b) => a.turn - b.turn);
  }, [standing]);

  if (map.seats === undefined || standing === 0) return null;

  const unheld = standing - held.reduce((sum, n) => sum + n, 0);
  const blocks = apportion([...order.map((slot) => held[slot] ?? 0), unheld], dots.length);
  const fills: string[] = [];
  blocks.forEach((n, i) => {
    const fill = i < order.length ? playerColor(order[i] as number) : UNHELD;
    for (let k = 0; k < n; k++) fills.push(fill);
  });

  // Where on the rim a block reaching from the left would have a winning share.
  const bar = Math.PI * (1 - rules.dominationShare);
  const pacts = order.flatMap((a) => {
    const b = state.pactPartner[a];
    if (b === null || b === undefined || b <= a || state.pactPartner[b] !== a) return [];
    return [{ a, b, share: ((held[a] ?? 0) + (held[b] ?? 0)) / standing }];
  });

  return (
    <section className="house" aria-label="Seats held">
      <svg viewBox="-1.12 -1.14 2.24 1.24" role="img" aria-label="The house, by seats held">
        {dots.map((dot, i) => (
          <circle key={i} cx={dot.x} cy={dot.y} r={0.036} fill={fills[i] ?? UNHELD} />
        ))}
        <line
          x1={Math.cos(bar) * 0.38}
          y1={-Math.sin(bar) * 0.38}
          x2={Math.cos(bar) * 1.09}
          y2={-Math.sin(bar) * 1.09}
          stroke="#d99a1c"
          strokeWidth={0.018}
          strokeDasharray="0.04 0.03"
          strokeLinecap="round"
        />
        <text x={0} y={0.02} textAnchor="middle" fontSize={0.2} fontWeight={700} fill="#2a1c3d">
          {standing}
        </text>
        <text x={0} y={-0.2} textAnchor="middle" fontSize={0.085} fill="#655a76">
          seats
        </text>
      </svg>
      <ul className="house-blocks">
        {order
          .filter((slot) => (held[slot] ?? 0) > 0)
          .map((slot) => (
            <li key={slot}>
              <span className="seat-dot" style={{ background: playerColor(slot) }} />
              {names[slot]?.split(/\s+/)[0]} <strong>{held[slot]}</strong>
            </li>
          ))}
        {pacts.map(({ a, b, share }) => (
          <li
            key={`${a}-${b}`}
            className={share >= rules.condominiumShare ? 'is-governing' : 'is-pact'}
          >
            <span className="seat-dot" style={{ background: playerColor(a) }} />
            <span className="seat-dot" style={{ background: playerColor(b) }} />
            together <strong>{Math.round(share * 100)}%</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
