import { useEffect, useMemo, useState } from 'react';
import type { GameView } from '@www/server/api-types';

import { api } from '../api.js';
import { playerColor } from '../format.js';
import { frontPage } from './frontPage.js';
import { mapFrame, outlines } from './mapFrame.js';
import { holdings, snapshots, type ReplayFrame } from './replayStrip.js';

/** How long each turn stays on screen while the replay plays itself. */
const STEP_MS = 1400;
const NEUTRAL = '#b8b2a4';
const WATER = '#8fbfca';

/**
 * A finished game, played back: the map changing hands turn by turn, with each turn's
 * headline over it and a bar under it showing how the land was shared out. It plays itself
 * once, then waits; the slider goes anywhere. The link to a finished game is the link to its
 * replay, so "watch what happened" is one paste into the group chat.
 */
export function Replay({ view }: { view: GameView }) {
  const [frames, setFrames] = useState<ReplayFrame[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .gameHistory(view.id)
      .then((history) => live && setFrames(history.frames))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [view.id]);

  const map = view.map;
  const frame = useMemo(() => mapFrame(map), [map]);
  const strip = useMemo(() => (frames === null ? [] : snapshots(map, frames)), [map, frames]);
  const last = strip.length - 1;

  useEffect(() => {
    if (!playing || last < 1) return;
    if (at >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setAt((n) => Math.min(last, n + 1)), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, at, last]);

  if (failed) return null;
  if (frames === null || strip.length === 0) {
    return <section className="replay is-loading">Winding the war back…</section>;
  }

  const seatName = (slot: number | null): string =>
    slot === null ? 'nobody' : (view.seats[slot]?.name ?? `seat ${slot}`);
  const now = strip[at] ?? strip[0];
  if (now === undefined) return null;
  const turn = at === 0 ? null : (frames[at - 1] ?? null);
  const headline = turn === null ? 'How it began' : frontPage(turn.report, map, seatName).headline;
  const held = holdings(now, view.seats.length);
  const land = held.reduce((sum, n) => sum + n, 0) || 1;

  const share = async () => {
    const url = window.location.href;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'Watch how it went', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // A dismissed share sheet rejects; nothing went wrong.
    }
  };

  return (
    <section className="replay" aria-label="Replay">
      <p className="replay-turn">{turn === null ? 'Before turn 1' : `Turn ${turn.turn}`}</p>
      <h3 className="replay-headline" key={at}>
        {headline}
      </h3>

      <div className={frame.scroll}>
        <svg className="map replay-map" viewBox={frame.viewBox} role="img" aria-label={headline}>
          {map.territories.flatMap((t) =>
            outlines(t).map((points, piece) => {
              const owner = now.owner[t.id] ?? null;
              const sunk = now.collapsed[t.id] === true;
              return (
                <polygon
                  key={`${t.id}-${piece}`}
                  points={points}
                  fill={sunk ? WATER : owner === null ? NEUTRAL : playerColor(owner)}
                  fillOpacity={sunk ? 0.55 : 1}
                  stroke="#fff"
                  strokeWidth={4 * frame.k}
                  strokeLinejoin="round"
                />
              );
            }),
          )}
        </svg>
      </div>

      {/* How the land is shared out, as one bar. */}
      <div className="replay-share" role="img" aria-label="Who holds how much">
        {held.map((n, slot) =>
          n === 0 ? null : (
            <span
              key={slot}
              style={{ flexGrow: n / land, background: playerColor(slot) }}
              title={`${seatName(slot)}: ${n}`}
            >
              {n / land > 0.12 ? seatName(slot).split(/\s+/)[0] : ''}
            </span>
          ),
        )}
      </div>

      <div className="replay-controls">
        <button
          type="button"
          className="replay-play"
          onClick={() => {
            if (at >= last) setAt(0);
            setPlaying(!playing || at >= last);
          }}
        >
          {playing ? 'Pause' : at >= last ? 'Watch again' : 'Play'}
        </button>
        <input
          type="range"
          min={0}
          max={last}
          value={at}
          aria-label="Turn"
          onChange={(e) => {
            setPlaying(false);
            setAt(Number(e.target.value));
          }}
        />
        <button type="button" onClick={() => void share()}>
          {copied ? 'Link copied' : 'Share'}
        </button>
      </div>
    </section>
  );
}
