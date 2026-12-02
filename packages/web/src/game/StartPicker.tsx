import { useMemo } from 'react';
import {
  catastrophesFor,
  MAX_START_CHOICES,
  powerAt,
  REAL_MAPS,
  realMap,
  scenariosFor,
} from '@www/engine';
import type { GeneratedMap, TerritoryId } from '@www/engine';

import { playerColor } from '../format.js';
import { Barriers } from './Barriers.js';
import { CITY_MARK, mapFrame, outlines, useOpenOn } from './mapFrame.js';

const INK = '#2a1c3d';
const ORDER = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');

/**
 * Which real map the game is on, as pictures. The host taps one to choose it; anyone else
 * seated taps one to vote for it, and the votes sit on the picture as dots in the voters'
 * colours. The outlines are the real maps, drawn small.
 */
export function MapChooser({
  mapId,
  canChange,
  busy,
  onChange,
  ballot,
}: {
  mapId: string;
  canChange: boolean;
  busy: boolean;
  onChange: (mapId: string) => void;
  ballot: Ballot;
}) {
  const maps = useMemo(
    () => REAL_MAPS.map((info) => ({ info, map: realMap(info.id, info.minPlayers, 'preview') })),
    [],
  );
  return (
    <div className="map-chooser" role="group" aria-label="Map">
      {maps.map(({ info, map }) => {
        const on = info.id === mapId;
        return (
          <button
            key={info.id}
            type="button"
            aria-pressed={on}
            className={ballot.mine === info.id ? 'is-my-vote' : undefined}
            disabled={busy || (!canChange && !on && ballot.cast === undefined)}
            onClick={() => {
              if (canChange) {
                if (!on) onChange(info.id);
              } else ballot.cast?.(ballot.mine === info.id ? null : info.id);
            }}
          >
            <Voters slots={ballot.votes[info.id]} />
            <svg viewBox={mapFrame(map).viewBox} aria-hidden="true">
              {map.territories.flatMap((t) =>
                outlines(t).map((points, i) => (
                  <polygon
                    key={`${t.id}-${i}`}
                    points={points}
                    fill={`hsl(${map.regions[t.regionId]?.hue ?? 0} 55% 62%)`}
                    stroke="#fff"
                    strokeWidth={mapFrame(map).unit * 0.008}
                  />
                )),
              )}
            </svg>
            <strong>{info.name}</strong>
            <span>
              {info.territories} places · {info.minPlayers}–{info.maxPlayers} players
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The votes on one question: who voted for each option, the viewer's own vote, and how to
 * cast one (absent for someone who is not seated, and for the host, whose tap decides).
 */
export interface Ballot {
  votes: Record<string, number[]>;
  mine: string | null;
  cast?: (option: string | null) => void;
}

/** Who voted for an option: one dot each, in their colour. */
function Voters({ slots }: { slots: number[] | undefined }) {
  if (slots === undefined || slots.length === 0) return null;
  return (
    <span
      className="voters"
      aria-label={`${slots.length} ${slots.length === 1 ? 'vote' : 'votes'}`}
    >
      {slots.map((slot) => (
        <i key={slot} style={{ background: playerColor(slot) }} />
      ))}
    </span>
  );
}

export interface Choice {
  id: string;
  year: string;
  name: string;
  /** One sentence, and then the longer telling. */
  line: string;
  story: string;
  /** How it goes, in order, where that says it better than a paragraph. */
  steps?: string[];
  off?: boolean;
}

/**
 * The options on one question, one under another. The host taps one to choose it and the rest
 * of the table taps to vote. Each opens to tell its history, and the chosen one is open
 * already, so people can read before they choose.
 */
export function Choices({
  label,
  tone,
  more,
  options,
  chosen,
  canChange,
  busy,
  onChange,
  ballot,
}: {
  label: string;
  tone: 'mode' | 'start' | 'disaster';
  /** What the fold is called, by option: "The history", "How it works". */
  more: (id: string) => string;
  options: Choice[];
  chosen: string | null;
  canChange: boolean;
  busy: boolean;
  onChange: (id: string) => void;
  ballot: Ballot;
}) {
  return (
    <div className={`choices choices-${tone}`} role="group" aria-label={label}>
      {/* The chosen one first, as a card; the rest beside each other under it. */}
      {[...options]
        .sort((x, y) => Number(y.id === chosen) - Number(x.id === chosen))
        .map((option) => {
          const on = option.id === chosen;
          return (
            <article
              key={option.id}
              className={`choice${on ? ' is-on' : ''}${ballot.mine === option.id ? ' is-my-vote' : ''}`}
            >
              <button
                type="button"
                aria-pressed={on}
                disabled={
                  busy || option.off === true || (!canChange && !on && ballot.cast === undefined)
                }
                onClick={() => {
                  if (canChange) {
                    if (!on) onChange(option.id);
                  } else ballot.cast?.(ballot.mine === option.id ? null : option.id);
                }}
              >
                {option.year !== '' && <span>{option.year}</span>}
                <strong>{option.name}</strong>
                <Voters slots={ballot.votes[option.id]} />
              </button>
              {/* Remade when it is chosen or dropped, so the chosen one opens by itself. */}
              <details key={on ? 'on' : 'off'} open={on}>
                <summary>{more(option.id)}</summary>
                <p className="choice-line">{option.line}</p>
                {option.story !== '' && <p>{option.story}</p>}
                {option.steps !== undefined && (
                  <ol>
                    {option.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                )}
              </details>
            </article>
          );
        })}
    </div>
  );
}

const FREE_DRAFT: Choice = {
  id: 'free',
  year: '',
  name: 'Free draft',
  line: 'No history and no favourites: everyone says where they would like to begin.',
  story:
    'Tap up to three places on the map, best first. When the game begins the seats are served in the order shown above the map. You get your first choice unless someone ahead of you has it or is starting right next door; then your second; then your third. Anyone left without a place is put as far from the others as the map allows.',
};

/**
 * How the game starts: a free draft, or a moment in history. The host taps one; the rest of
 * the table votes.
 */
export function ScenarioChooser({
  mapId,
  scenarioId,
  seats,
  canChange,
  busy,
  onChange,
  ballot,
}: {
  mapId: string;
  scenarioId: string | null;
  /** How many are at the table: a scenario with fewer powers cannot be chosen. */
  seats: number;
  canChange: boolean;
  busy: boolean;
  onChange: (scenarioId: string | null) => void;
  ballot: Ballot;
}) {
  return (
    <Choices
      label="How it starts"
      tone="start"
      more={(id) => (id === 'free' ? 'How it works' : 'The history')}
      options={[FREE_DRAFT, ...scenariosFor(mapId).map((s) => ({ ...s, off: s.powers < seats }))]}
      chosen={scenarioId ?? 'free'}
      canChange={canChange}
      busy={busy}
      onChange={(id) => onChange(id === 'free' ? null : id)}
      ballot={ballot}
    />
  );
}

/** Which catastrophe the map gets. The host taps one; the rest of the table votes. */
export function CatastropheChooser({
  mapId,
  catastropheId,
  canChange,
  busy,
  onChange,
  ballot,
}: {
  mapId: string;
  catastropheId: string | null;
  canChange: boolean;
  busy: boolean;
  onChange: (catastropheId: string) => void;
  ballot: Ballot;
}) {
  return (
    <Choices
      label="Catastrophe"
      tone="disaster"
      more={() => 'The history'}
      options={catastrophesFor(mapId)}
      chosen={catastropheId}
      canChange={canChange}
      busy={busy}
      onChange={onChange}
      ballot={ballot}
    />
  );
}

/** How strongly each wave is tinted: the first to go burns hottest, the last barely shows. */
const HEAT = [0.62, 0.44, 0.3, 0.2, 0.12, 0.07];
/** A first, second and third choice, told apart by size and metal, not by a number. */
const MEDALS = [
  { fill: '#ffcf5c', scale: 1 },
  { fill: '#d9d9e3', scale: 0.78 },
  { fill: '#d39a6a', scale: 0.62 },
];

/**
 * The lobby's map, where each player says where they would like to start: up to three places,
 * best first. Regions are tinted so the map reads as countries of countries.
 *
 * The catastrophe is drawn on it, not described beside it. Where it begins pulses; the land
 * is stained in the order it will be lost, darkest first, and the stain breathes outward
 * from the origin so the direction can be seen; arrows run from the origin into what goes
 * next. Ground it never reaches is clean.
 *
 * Your own choices are stars, gold then silver then bronze. Everyone else's first choice is
 * their initials in a dashed ring: a wish, not a claim, until the game starts.
 */
export function StartPicker({
  map,
  seats,
  picks,
  choices,
  mySlot,
  busy,
  onChoose,
}: {
  map: GeneratedMap;
  /** Seat names by slot; null for an empty seat. */
  seats: (string | null)[];
  /** Everyone's first choice, by slot. */
  picks: (TerritoryId | null)[];
  /** The viewer's own list, best first. */
  choices: TerritoryId[];
  mySlot: number | null;
  busy: boolean;
  onChoose: (territories: TerritoryId[]) => void;
}) {
  const frame = useMemo(() => mapFrame(map), [map]);
  const nameFont = frame.unit * 0.03;
  const wishes = new Map<TerritoryId, number[]>();
  picks.forEach((territory, slot) => {
    if (territory === null || slot === mySlot) return;
    wishes.set(territory, [...(wishes.get(territory) ?? []), slot]);
  });
  const origins = map.catastrophe?.origins ?? [];
  const begins = new Set(origins);
  // What goes next after the origin: its neighbours that are not themselves where it began.
  const arrows = origins.flatMap((from) =>
    (map.adjacency[from] ?? [])
      .filter((to) => !begins.has(to) && (map.territories[to]?.wave ?? -1) >= 0)
      .map((to) => ({ from, to })),
  );
  // On a phone the map opens on where the catastrophe begins: the thing to plan around.
  const box = useOpenOn(frame, map.territories[origins[0] ?? -1]?.centroid[0] ?? null);
  const toggle = (id: TerritoryId) => {
    if (busy || mySlot === null) return;
    if (choices.includes(id)) onChoose(choices.filter((c) => c !== id));
    else if (choices.length < MAX_START_CHOICES) onChoose([...choices, id]);
  };

  return (
    <div className={frame.scroll} ref={box}>
      <svg className="map start-picker" viewBox={frame.viewBox} role="img" aria-label="Map">
        <defs>
          <marker
            id="spread-arrow"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill="#7a1a10" />
          </marker>
        </defs>

        {map.territories.map((t) => {
          const rank = choices.indexOf(t.id);
          // In a historical start the only places to choose are where its powers start.
          const power = powerAt(map, t.id);
          const allowed = map.scenario === undefined || power !== null;
          const open =
            allowed && mySlot !== null && (rank >= 0 || choices.length < MAX_START_CHOICES);
          const hue = map.regions[t.regionId]?.hue ?? 0;
          return (
            <g
              key={t.id}
              className={open ? 'is-open' : undefined}
              role={open ? 'button' : undefined}
              aria-label={
                rank >= 0
                  ? `${t.name}, your ${ORDER[rank]?.toLowerCase() ?? ''} choice. Take it off`
                  : open
                    ? `Choose ${t.name}`
                    : undefined
              }
              onClick={() => toggle(t.id)}
            >
              {outlines(t).map((points, i) => (
                <polygon
                  key={i}
                  points={points}
                  fill={`hsl(${hue} 58% 72%)`}
                  fillOpacity={allowed ? 1 : 0.42}
                  stroke={rank >= 0 ? '#ffcf5c' : '#fff'}
                  strokeWidth={(rank >= 0 ? 14 : 6) * frame.k}
                  strokeLinejoin="round"
                />
              ))}
              <title>
                {t.name} · {map.regions[t.regionId]?.name ?? ''}
                {t.wave >= 0 ? ` · ${ORDER[t.wave] ?? 'later'} to go` : ' · never taken'}
              </title>
            </g>
          );
        })}

        <Barriers map={map} frame={frame} />

        {/* Cities, so a start can be chosen for one. */}
        <g pointerEvents="none" aria-hidden="true">
          {(map.cities ?? []).map((city) => {
            const t = map.territories[city.territory];
            if (t === undefined) return null;
            return (
              <path
                key={`city${city.territory}`}
                transform={`translate(${t.centroid[0]} ${t.centroid[1] - nameFont * 0.9}) scale(${frame.unit * 0.02})`}
                d={CITY_MARK}
                fill="#ffcf5c"
                stroke={INK}
                strokeWidth={0.16}
                strokeLinejoin="round"
              />
            );
          })}
        </g>

        {/* The catastrophe, drawn: a stain in the order the land is lost, breathing outward. */}
        <g pointerEvents="none" aria-hidden="true">
          {map.territories.flatMap((t) =>
            t.wave < 0
              ? []
              : outlines(t).map((points, i) => (
                  <polygon
                    key={`h${t.id}-${i}`}
                    className="spread-heat"
                    points={points}
                    fill="#b3261a"
                    fillOpacity={HEAT[t.wave] ?? 0.05}
                    style={{ animationDelay: `${t.wave * 0.45}s` }}
                  />
                )),
          )}
          {arrows.map(({ from, to }) => {
            const [ax, ay] = map.territories[from]?.centroid ?? [0, 0];
            const [bx, by] = map.territories[to]?.centroid ?? [0, 0];
            // From a little outside the origin's middle to most of the way into the next place.
            const at = (f: number) => `${ax + (bx - ax) * f} ${ay + (by - ay) * f}`;
            return (
              <path
                key={`a${from}-${to}`}
                className="spread-arrow"
                d={`M${at(0.28)}L${at(0.8)}`}
                stroke="#7a1a10"
                strokeWidth={frame.unit * 0.009}
                strokeLinecap="round"
                strokeDasharray={`${frame.unit * 0.02} ${frame.unit * 0.016}`}
                markerEnd="url(#spread-arrow)"
              />
            );
          })}
          {origins.map((id) => {
            const [x, y] = map.territories[id]?.centroid ?? [0, 0];
            return (
              <g key={`o${id}`}>
                <circle className="spread-ring" cx={x} cy={y} r={frame.unit * 0.05} />
                <circle
                  className="spread-ring"
                  style={{ animationDelay: '0.9s' }}
                  cx={x}
                  cy={y}
                  r={frame.unit * 0.05}
                />
                <circle
                  cx={x}
                  cy={y}
                  r={frame.unit * 0.022}
                  fill="#7a1a10"
                  stroke="#fff"
                  strokeWidth={frame.unit * 0.006}
                />
              </g>
            );
          })}
        </g>

        {map.territories.map((t) => {
          const rank = choices.indexOf(t.id);
          const wanting = wishes.get(t.id) ?? [];
          const [x, y] = t.centroid;
          if (rank >= 0) {
            const medal = MEDALS[rank] ?? MEDALS[2];
            const r = frame.unit * 0.07 * (medal?.scale ?? 1);
            return (
              <path
                key={`m${t.id}`}
                pointerEvents="none"
                transform={`translate(${x} ${y}) scale(${r})`}
                d="M0 -1L0.29 -0.4L0.95 -0.31L0.47 0.15L0.59 0.81L0 0.5L-0.59 0.81L-0.47 0.15L-0.95 -0.31L-0.29 -0.4z"
                fill={medal?.fill}
                stroke={INK}
                strokeWidth={0.09}
                strokeLinejoin="round"
              />
            );
          }
          if (wanting.length > 0) {
            const r = frame.unit * 0.045;
            return (
              <g key={`p${t.id}`} pointerEvents="none">
                {wanting.slice(0, 3).map((slot, i) => (
                  <g
                    key={slot}
                    transform={`translate(${x + (i - (Math.min(wanting.length, 3) - 1) / 2) * r * 1.5} ${y})`}
                  >
                    <circle
                      r={r}
                      fill="#fff"
                      stroke={playerColor(slot)}
                      strokeWidth={r * 0.28}
                      strokeDasharray={`${r * 0.5} ${r * 0.3}`}
                    />
                    <text
                      fontSize={r * 0.9}
                      fontWeight={700}
                      fill={INK}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {initials(seats[slot] ?? '?')}
                    </text>
                  </g>
                ))}
              </g>
            );
          }
          // A power is named on its ground, on a banner; nothing else is named in a scenario.
          const power = powerAt(map, t.id);
          if (power !== null) {
            const width = Math.max(power.length * nameFont * 0.62, nameFont * 4);
            return (
              <g key={`n${t.id}`} pointerEvents="none">
                <rect
                  x={x - width / 2}
                  y={y - nameFont * 0.85}
                  width={width}
                  height={nameFont * 1.7}
                  rx={nameFont * 0.4}
                  fill={INK}
                />
                <text
                  x={x}
                  y={y}
                  fontSize={nameFont}
                  fontWeight={700}
                  fill="#ffcf5c"
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {power}
                </text>
              </g>
            );
          }
          if (map.scenario !== undefined) return null;
          if (frame.tiny.has(t.id) || begins.has(t.id)) return null;
          return (
            <text
              key={`n${t.id}`}
              x={x}
              y={y}
              fontSize={nameFont}
              fontWeight={600}
              fill={INK}
              fillOpacity={0.8}
              textAnchor="middle"
              dominantBaseline="central"
              pointerEvents="none"
            >
              {t.name}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
