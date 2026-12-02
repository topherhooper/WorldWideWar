import { useMemo } from 'react';
import { pickProblem, REAL_MAPS, realMap } from '@www/engine';
import type { GeneratedMap, TerritoryId } from '@www/engine';

import { playerColor } from '../format.js';
import { mapFrame, outlines } from './mapFrame.js';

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
 * Which real map the game is on, as three pictures. The host taps one; everyone else sees
 * which it is. The outlines are the real maps, drawn small.
 */
export function MapChooser({
  mapId,
  canChange,
  busy,
  onChange,
}: {
  mapId: string;
  canChange: boolean;
  busy: boolean;
  onChange: (mapId: string) => void;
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
            disabled={busy || (!canChange && !on)}
            onClick={() => {
              if (canChange && !on) onChange(info.id);
            }}
          >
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
 * The lobby's map, where each player picks where they start. Regions are tinted so the map
 * reads as countries of countries; a pick is that player's colour with their initials on it.
 * Places you may not take (somebody's pick, or right next to one) step back, so what is left
 * bright is what you can have.
 */
export function StartPicker({
  map,
  seats,
  picks,
  mySlot,
  busy,
  onPick,
}: {
  map: GeneratedMap;
  /** Seat names by slot; null for an empty seat. */
  seats: (string | null)[];
  picks: (TerritoryId | null)[];
  mySlot: number | null;
  busy: boolean;
  onPick: (territory: TerritoryId | null) => void;
}) {
  const frame = useMemo(() => mapFrame(map), [map]);
  const mine = mySlot === null ? null : (picks[mySlot] ?? null);
  const pickedBy = new Map<TerritoryId, number>();
  picks.forEach((territory, slot) => {
    if (territory !== null) pickedBy.set(territory, slot);
  });
  const nameFont = frame.unit * 0.03;

  return (
    <div className={frame.scroll}>
      <svg className="map start-picker" viewBox={frame.viewBox} role="img" aria-label={`Map`}>
        {map.territories.map((t) => {
          const owner = pickedBy.get(t.id);
          const problem =
            mySlot === null || owner !== undefined ? null : pickProblem(map, picks, mySlot, t.id);
          const open = mySlot !== null && owner === undefined && problem === null;
          const isMine = mine === t.id;
          const hue = map.regions[t.regionId]?.hue ?? 0;
          return (
            <g
              key={t.id}
              className={open || isMine ? 'is-open' : undefined}
              data-wave={t.wave >= 0 ? t.wave : undefined}
              role={open || isMine ? 'button' : undefined}
              aria-label={
                isMine
                  ? `${t.name}, your start. Give it up`
                  : open
                    ? `Start in ${t.name}`
                    : undefined
              }
              onClick={() => {
                if (busy) return;
                if (isMine) onPick(null);
                else if (open) onPick(t.id);
              }}
            >
              {outlines(t).map((points, i) => (
                <polygon
                  key={i}
                  points={points}
                  fill={owner !== undefined ? playerColor(owner) : `hsl(${hue} 58% 70%)`}
                  fillOpacity={owner !== undefined || open ? 1 : 0.38}
                  stroke={isMine ? '#ffcf5c' : '#fff'}
                  strokeWidth={(isMine ? 14 : 6) * frame.k}
                  strokeLinejoin="round"
                />
              ))}
              <title>
                {t.name} · {map.regions[t.regionId]?.name ?? ''}
                {t.wave >= 0 ? ` · ${ORDER[t.wave] ?? 'later'} to go` : ' · never taken'}
                {problem !== null ? ` · ${problem}` : ''}
              </title>
            </g>
          );
        })}

        {map.territories.map((t) => {
          const owner = pickedBy.get(t.id);
          if (owner !== undefined) {
            const r = frame.unit * 0.055;
            return (
              <g key={`p${t.id}`} pointerEvents="none">
                <circle
                  cx={t.centroid[0]}
                  cy={t.centroid[1]}
                  r={r}
                  fill="#fff"
                  stroke={INK}
                  strokeWidth={r * 0.14}
                />
                <text
                  x={t.centroid[0]}
                  y={t.centroid[1]}
                  fontSize={r * 0.95}
                  fontWeight={700}
                  fill={INK}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {initials(seats[owner] ?? '?')}
                </text>
              </g>
            );
          }
          if (frame.tiny.has(t.id)) return null;
          // When the catastrophe reaches it: 1 is first. Ground it never reaches has no number.
          const when = t.wave >= 0 ? t.wave + 1 : null;
          return (
            <g key={`n${t.id}`} pointerEvents="none">
              {when !== null && (
                <text
                  x={t.centroid[0]}
                  y={t.centroid[1] + nameFont * 1.25}
                  fontSize={nameFont * 0.95}
                  fontWeight={700}
                  fill={when === 1 ? '#b3321c' : INK}
                  fillOpacity={when === 1 ? 1 : 0.55}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {when === 1 ? '✹ 1' : when}
                </text>
              )}
              <text
                x={t.centroid[0]}
                y={t.centroid[1]}
                fontSize={nameFont}
                fontWeight={600}
                fill={INK}
                fillOpacity={0.8}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {t.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
