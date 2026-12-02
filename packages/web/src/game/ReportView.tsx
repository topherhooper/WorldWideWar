import { useMemo } from 'react';
import { describeEvent } from '@www/engine';
import type { GeneratedMap, TiersResult, TurnReport } from '@www/engine';
import type { GameView } from '@www/server/api-types';

import { playerColor } from '../format.js';
import { frontPage } from './frontPage.js';
import { mapFrame, outlines } from './mapFrame.js';

interface Props {
  view: GameView;
  map: GeneratedMap;
  report: TurnReport;
}

/** The picture on the front page: the map, with what changed hands inked in. */
function ChangedMap({
  map,
  changed,
}: {
  map: GeneratedMap;
  changed: { territory: number; winner: number | null }[];
}) {
  const frame = useMemo(() => mapFrame(map), [map]);
  const now = new Map(changed.map((c) => [c.territory, c.winner]));
  return (
    <figure className="paper-map">
      <svg viewBox={frame.viewBox} role="img" aria-label="What changed hands">
        {map.territories.flatMap((t) =>
          outlines(t).map((points, i) => {
            const winner = now.get(t.id);
            return (
              <polygon
                key={`${t.id}-${i}`}
                points={points}
                fill={
                  winner === undefined
                    ? '#e4dccb'
                    : winner === null
                      ? '#8a8578'
                      : playerColor(winner)
                }
                stroke="#2a1c3d"
                strokeOpacity={winner === undefined ? 0.25 : 0.9}
                strokeWidth={(winner === undefined ? 3 : 9) * frame.k}
              />
            );
          }),
        )}
      </svg>
      <figcaption>What changed hands</figcaption>
    </figure>
  );
}

/**
 * Last turn, as the front page of a newspaper. The paper is named for the map, the headline
 * is whatever the story was (frontPage.ts decides), and the rest is the turn by section.
 */
export function ReportView({ view, map, report }: Props) {
  const seatName = (slot: number | null): string =>
    slot === null ? 'nobody' : (view.seats[slot]?.name ?? `seat ${slot}`);
  const page = useMemo(
    () => frontPage(report, map, seatName),
    // seatName reads only the seats, which do not change within a report.
    [report, map, view.seats],
  );
  const tiers = report.tiers ?? [];
  const events = report.world.filter(
    (w) => w.kind === 'global_event' || w.kind === 'event_announced',
  );

  const Section = ({ title, lines }: { title: string; lines: string[] }) =>
    lines.length === 0 ? null : (
      <section>
        <h4>{title}</h4>
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </section>
    );

  return (
    <article className="paper">
      <header className="paper-head">
        <p className="paper-name">{page.paper}</p>
        <p className="paper-line">
          <span>Turn {report.turn}</span>
          <span>{view.presetName}</span>
          <span>Price: one army</span>
        </p>
      </header>

      <h3
        className="paper-headline"
        style={page.lead !== null ? { ['--lead' as string]: playerColor(page.lead) } : undefined}
      >
        {page.headline}
      </h3>
      <p className="paper-deck">{page.deck}</p>

      {page.changed.length > 0 && <ChangedMap map={map} changed={page.changed} />}

      <div className="paper-columns">
        <Section title="Politics" lines={page.politics} />
        <Section title="The front" lines={page.front} />
        <Section title={map.catastrophe?.name ?? 'The weather'} lines={page.weather} />
        <Section title="Money" lines={page.money} />
        {events.length > 0 && (
          <section>
            <h4>Notices</h4>
            {events.map((w, i) =>
              w.kind === 'global_event' || w.kind === 'event_announced' ? (
                <p key={i}>
                  {w.kind === 'global_event' ? 'In effect' : 'Announced for next turn'}:{' '}
                  {describeEvent(w.id)}
                </p>
              ) : null,
            )}
          </section>
        )}

        {tiers.length > 0 && (
          <section>
            <h4>The lists{report.revealedTopic ? `: ${report.revealedTopic}` : ''}</h4>
            {view.rules.tiersPayout === 'pooled' &&
              (() => {
                // The pool is the sum of what everyone put in, including players with no
                // land left, whose reads are the only thing they can still contribute.
                const pool = tiers.reduce(
                  (sum: number, r: TiersResult) => sum + (r.incomeDelta ?? 0),
                  0,
                );
                const holders = view.state?.status.filter((st) => st === 'active').length ?? 0;
                return (
                  <p>
                    The coalition read itself for <strong>{pool}</strong>{' '}
                    {Math.abs(pool) === 1 ? 'army' : 'armies'}
                    {holders > 0 && pool !== 0
                      ? `, split among the ${holders} still holding ground`
                      : ''}
                    .
                  </p>
                );
              })()}
            {tiers.map((t: TiersResult) => (
              <p key={`t${t.slot}`}>
                <strong>{seatName(t.slot)}</strong>
                {t.revealed !== null ? `: ${t.revealed.join(' › ')}` : ' wrote no list'}
                {t.guesses.map((g, i) => (
                  <span key={i} className="paper-aside">
                    read {seatName(g.target)} {g.score}/12
                  </span>
                ))}
                {t.bestRead !== null && t.bestRead.score >= 10 && (
                  <span className="paper-aside">
                    {seatName(t.bestRead.guesser)} read {seatName(t.slot)} like a book,{' '}
                    {t.bestRead.score}/12
                  </span>
                )}
                {view.rules.tiersPayout !== 'multiplier' && (t.incomeDelta ?? 0) !== 0 && (
                  <span className="paper-aside">
                    {(t.incomeDelta ?? 0) > 0 ? '+' : ''}
                    {t.incomeDelta ?? 0}{' '}
                    {view.rules.tiersPayout === 'pooled' ? 'to the coalition' : 'armies'}
                  </span>
                )}
              </p>
            ))}
          </section>
        )}
      </div>

      {report.result !== null && (
        <footer className="paper-result">
          Final standings: {report.result.standings.map((s) => seatName(s)).join(' › ')}
        </footer>
      )}
    </article>
  );
}
