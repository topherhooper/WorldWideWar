import { useEffect, type JSX } from 'react';

/**
 * The drawn scenes that head an invitation, a lobby and a game's explanation: one for each
 * kind of get-together, in the garden's hand and its whole palette (the orange, yellow, teal,
 * pink and green of the front page, not only the iris purple). A murder-mystery dinner and
 * ten days of war should not look like the same event with different words.
 *
 * Every scene is 320 by 140 and is cropped to fill whatever box it is given.
 */

export type SceneName = 'dinner' | 'bedtime' | 'cards' | 'map' | 'house' | 'apart';

/** Which scene a get-together gets: the game's, or else a house or phones for where it is. */
export function sceneFor(
  game: { kind: string; mode?: string | null } | null | undefined,
  online = false,
): SceneName {
  if (game != null) {
    if (game.kind === 'party') return game.mode === 'together' ? 'bedtime' : 'dinner';
    if (game.kind === 'cards') return 'cards';
    return 'map';
  }
  return online ? 'apart' : 'house';
}

const C = {
  plum: '#3a2350',
  iris: '#5e367c',
  orange: '#e8662c',
  yellow: '#e3b93a',
  gold: '#ffcf5c',
  teal: '#6cc3cf',
  sea: '#1f7f8c',
  pink: '#c2437a',
  green: '#9cc77e',
  leaf: '#4f8038',
  paper: '#fdfcf9',
  cream: '#f6d9a8',
};

function Candle({ x, top }: { x: number; top: number }) {
  return (
    <g>
      <circle cx={x} cy={top - 8} r="17" fill={C.gold} opacity="0.16" />
      <rect x={x - 4} y={top} width="8" height={112 - top} rx="2" fill={C.cream} />
      <path
        className="scene-flame"
        d={`M${x} ${top - 16}C${x + 6} ${top - 8} ${x + 5} ${top - 1} ${x} ${top - 1}C${x - 5} ${top - 1} ${x - 6} ${top - 8} ${x} ${top - 16}z`}
        fill={C.gold}
      />
    </g>
  );
}

/** A long table at night: candles, plates, bunting, a rose for the story. */
function Dinner() {
  const flags = [C.orange, C.gold, C.teal, C.pink, C.green, C.orange, C.gold, C.teal, C.pink];
  return (
    <>
      <rect width="320" height="140" fill={C.plum} />
      <path d="M0 14Q160 44 320 14" fill="none" stroke="#fff" strokeOpacity="0.35" />
      {flags.map((fill, i) => {
        const x = 18 + i * 35.5;
        const y = 14 + 30 * (1 - ((x - 160) / 160) ** 2) * 0.5;
        return <path key={i} d={`M${x - 8} ${y}h16l-8 17z`} fill={fill} />;
      })}
      <ellipse cx="160" cy="132" rx="172" ry="36" fill={C.paper} />
      <ellipse cx="160" cy="134" rx="172" ry="36" fill="none" stroke="#eadff5" strokeWidth="3" />
      {[62, 258].map((x) => (
        <g key={x}>
          <circle cx={x} cy="124" r="15" fill="#eadff5" stroke={C.iris} strokeWidth="2" />
          <circle cx={x} cy="124" r="8" fill={C.paper} />
        </g>
      ))}
      <Candle x={124} top={74} />
      <Candle x={160} top={58} />
      <Candle x={196} top={74} />
      <g transform="translate(160 122)">
        <path d="M-16 4Q0 -4 16 4" fill="none" stroke={C.leaf} strokeWidth="3" />
        <circle r="7" fill={C.pink} />
        <path d="M-3 -1a3 3 0 1 1 6 0" fill="none" stroke="#fff" strokeOpacity="0.7" />
      </g>
    </>
  );
}

/** A tower at dusk with one window lit, a moon, and stars that blink. */
function Bedtime() {
  const stars = [
    [34, 26],
    [78, 50],
    [122, 18],
    [176, 40],
    [214, 16],
    [262, 52],
    [296, 24],
    [150, 66],
  ] as const;
  return (
    <>
      <defs>
        <linearGradient id="scene-dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#23265c" />
          <stop offset="1" stopColor={C.iris} />
        </linearGradient>
      </defs>
      <rect width="320" height="140" fill="url(#scene-dusk)" />
      {stars.map(([x, y], i) => (
        <circle
          key={i}
          className="scene-star"
          style={{ animationDelay: `${i * 0.37}s` }}
          cx={x}
          cy={y}
          r={i % 3 === 0 ? 2.2 : 1.5}
          fill="#fff"
        />
      ))}
      <circle cx="252" cy="40" r="20" fill={C.gold} />
      <circle cx="261" cy="34" r="18" fill="#2b2e66" />
      <path d="M0 122Q80 92 170 116T320 104V140H0z" fill="#2f5a36" />
      <path d="M0 132Q110 108 200 126T320 120V140H0z" fill={C.leaf} />
      <g transform="translate(92 0)">
        <rect x="-15" y="62" width="30" height="62" fill={C.cream} />
        <path d="M-22 64L0 28l22 36z" fill={C.pink} />
        <path d="M0 28v-12l11 5-11 5" fill={C.orange} />
        <rect className="scene-window" x="-6" y="78" width="12" height="16" rx="6" fill={C.gold} />
        <rect x="-15" y="110" width="30" height="4" fill="#e3c48c" />
      </g>
      <text x="126" y="72" fill="#fff" fillOpacity="0.7" fontSize="13" fontWeight="700">
        z
      </text>
      <text x="138" y="60" fill="#fff" fillOpacity="0.5" fontSize="10" fontWeight="700">
        z
      </text>
    </>
  );
}

/** A felt table, a fanned hand, a stack of chips. */
function Cards() {
  const hand = [
    ['♥', C.pink],
    ['♠', C.plum],
    ['★', C.orange],
    ['♦', C.pink],
    ['♣', C.plum],
  ] as const;
  return (
    <>
      <rect width="320" height="140" fill="#2f6b3a" />
      <ellipse cx="160" cy="150" rx="210" ry="120" fill="#3b8048" />
      <ellipse cx="160" cy="150" rx="210" ry="120" fill="none" stroke="#28592f" strokeWidth="6" />
      <g className="scene-hand">
        {hand.map(([suit, ink], i) => (
          <g key={i} transform={`rotate(${(i - 2) * 15} 160 196)`}>
            <rect x="136" y="44" width="48" height="70" rx="6" fill={C.paper} stroke="#d6cbe4" />
            <text x="160" y="88" textAnchor="middle" fontSize="26" fill={ink}>
              {suit}
            </text>
          </g>
        ))}
      </g>
      {[C.orange, C.gold, C.teal].map((fill, i) => (
        <g key={fill} transform={`translate(${268 - i * 5} ${112 - i * 9})`}>
          <ellipse rx="19" ry="8" fill={fill} stroke="#fff" strokeWidth="2" strokeDasharray="5 4" />
        </g>
      ))}
      <ellipse
        cx="50"
        cy="112"
        rx="19"
        ry="8"
        fill={C.pink}
        stroke="#fff"
        strokeWidth="2"
        strokeDasharray="5 4"
      />
    </>
  );
}

/** A made-up map: four countries on a sea, capitals, and orders marching between them. */
function WarMap() {
  return (
    <>
      <defs>
        <linearGradient id="scene-sea" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={C.teal} />
          <stop offset="1" stopColor={C.sea} />
        </linearGradient>
      </defs>
      <rect width="320" height="140" fill="url(#scene-sea)" />
      <path d="M18 30Q60 6 110 22T128 70Q96 96 54 86T18 30z" fill={C.orange} />
      <path d="M128 18Q190 2 236 26T222 74Q176 84 140 66T128 18z" fill={C.yellow} />
      <path d="M40 92Q96 78 148 96T170 134H30Q14 112 40 92z" fill={C.green} />
      <path d="M178 84Q232 66 290 88T306 134H182Q160 108 178 84z" fill={C.pink} />
      <path d="M244 20Q286 14 304 40T282 68Q256 60 244 20z" fill={C.paper} opacity="0.85" />
      {[
        [72, 52],
        [184, 42],
        [98, 114],
        [240, 108],
      ].map(([x, y]) => (
        <g key={`${x}`}>
          <circle cx={x} cy={y} r="6.5" fill="#fff" />
          <circle cx={x} cy={y} r="3" fill={C.plum} />
        </g>
      ))}
      <g fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 7">
        <path className="scene-march" d="M84 52Q130 30 172 40" />
        <path className="scene-march" d="M108 110Q170 90 228 104" />
        <path className="scene-march" d="M190 54Q214 76 236 96" />
      </g>
      <path
        d="M166 34l10 6-11 5"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M221 98l10 6-11 5"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </>
  );
}

/** Somebody's house on the hill, windows lit, the garden out front. */
function House() {
  return (
    <>
      <defs>
        <linearGradient id="scene-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6fbfd0" />
          <stop offset="1" stopColor="#fdf2d2" />
        </linearGradient>
      </defs>
      <rect width="320" height="140" fill="url(#scene-sky)" />
      <circle cx="262" cy="34" r="18" fill={C.gold} />
      <path d="M0 108Q90 70 180 98T320 86V140H0z" fill={C.green} />
      <path d="M0 126Q120 100 220 120T320 112V140H0z" fill={C.leaf} />
      <g transform="translate(132 0)">
        <rect x="-38" y="62" width="76" height="52" fill={C.paper} />
        <path d="M-48 64L0 26l48 38z" fill={C.pink} />
        <rect x="18" y="32" width="10" height="20" fill={C.iris} />
        <rect x="-9" y="84" width="18" height="30" rx="2" fill={C.orange} />
        <circle cx="5" cy="100" r="1.6" fill="#fff" />
        <rect className="scene-window" x="-30" y="74" width="14" height="14" rx="2" fill={C.gold} />
        <rect className="scene-window" x="16" y="74" width="14" height="14" rx="2" fill={C.gold} />
      </g>
      <path d="M124 114Q118 128 96 140h72q-24-12-28-26z" fill={C.cream} />
      {[
        [38, C.pink],
        [62, C.gold],
        [214, C.orange],
        [244, '#fff'],
        [286, C.iris],
      ].map(([x, fill]) => (
        <g key={`${x}`} className="scene-sway">
          <path d={`M${x} 140V118`} stroke={C.leaf} strokeWidth="2.5" />
          <circle cx={x as number} cy="114" r="6" fill={fill as string} />
          <circle cx={x as number} cy="114" r="2" fill={C.plum} opacity="0.5" />
        </g>
      ))}
    </>
  );
}

/** Everyone where they are: phones in the sky, joined by dotted lines. */
function Apart() {
  const phones = [
    [58, 64, -10, C.orange],
    [160, 46, 4, C.pink],
    [262, 68, 12, C.gold],
  ] as const;
  return (
    <>
      <defs>
        <linearGradient id="scene-air" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3f9fb6" />
          <stop offset="1" stopColor="#cfe9e6" />
        </linearGradient>
      </defs>
      <rect width="320" height="140" fill="url(#scene-air)" />
      <g fill="#fff" opacity="0.75">
        <ellipse cx="96" cy="24" rx="30" ry="9" />
        <ellipse cx="232" cy="18" rx="24" ry="7" />
      </g>
      <g fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 7">
        <path className="scene-march" d="M74 56Q116 26 146 40" />
        <path className="scene-march" d="M176 42Q220 30 248 58" />
      </g>
      {phones.map(([x, y, turn, screen], i) => (
        <g
          key={x}
          className="scene-bob"
          style={{ animationDelay: `${i * 0.5}s` }}
          transform={`rotate(${turn} ${x} ${y})`}
        >
          <rect x={x - 17} y={y - 28} width="34" height="56" rx="7" fill={C.plum} />
          <rect x={x - 13} y={y - 22} width="26" height="40" rx="3" fill={screen} />
          <circle cx={x} cy={y - 6} r="7" fill="#fff" opacity="0.9" />
          <path d={`M${x - 11} ${y + 14}q11 -12 22 0`} fill="#fff" opacity="0.9" />
        </g>
      ))}
      <path d="M0 122Q90 100 180 118T320 108V140H0z" fill={C.green} />
      <path d="M0 132Q120 116 220 130T320 124V140H0z" fill={C.leaf} />
    </>
  );
}

/**
 * The weather of the whole page. The garden is not always sunshine: a murder-mystery dinner
 * happens at night, cards at golden hour, a war under a heavy sky. The sky and the flower bed
 * behind every panel follow the scene (styles.css, `html[data-mood]`).
 */
export type Mood = 'day' | 'night' | 'dusk' | 'storm';

const MOODS: Record<SceneName, Mood> = {
  dinner: 'night',
  bedtime: 'night',
  cards: 'dusk',
  map: 'storm',
  house: 'day',
  apart: 'day',
};
export const moodOf = (scene: SceneName): Mood => MOODS[scene];

/** Sets the page's weather while the calling page is shown, and puts the day back after. */
export function useMood(mood: Mood): void {
  useEffect(() => {
    const root = document.documentElement;
    if (mood === 'day') {
      delete root.dataset.mood;
      return;
    }
    root.dataset.mood = mood;
    return () => {
      delete root.dataset.mood;
    };
  }, [mood]);
}

const DRAWN: Record<SceneName, () => JSX.Element> = {
  dinner: Dinner,
  bedtime: Bedtime,
  cards: Cards,
  map: WarMap,
  house: House,
  apart: Apart,
};

export function Scene({ name, className = '' }: { name: SceneName; className?: string }) {
  const Drawn = DRAWN[name];
  return (
    <svg
      className={`scene ${className}`}
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <Drawn />
    </svg>
  );
}
