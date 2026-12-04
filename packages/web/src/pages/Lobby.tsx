import { useState } from 'react';
import type { GameView } from '@www/server/api-types';
import { TIERS_LIST_SIZE, normalizeTiersList, powerAt } from '@www/engine';

import { api, ApiError } from '../api.js';
import { DeleteGame } from '../game/DeleteGame.js';
import { GameSetup } from '../game/GameSetup.js';
import { LobbyInvite } from '../LobbyInvite.js';
import { useMood } from '@www/site/scenes';
import {
  CatastropheChooser,
  MapChooser,
  ScenarioChooser,
  StartPicker,
  type Ballot,
} from '../game/StartPicker.js';
import { HowToPlay } from '../game/HowToPlay.js';
import { HowToVideo } from '../game/HowToVideo.js';
import { ModeChooser } from '../game/ModeChooser.js';
import { playerColor } from '../format.js';

const TIER_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

interface Props {
  view: GameView;
  onChanged: () => Promise<unknown>;
}

export function Lobby({ view, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<string[]>(new Array<string>(TIERS_LIST_SIZE).fill(''));

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'request failed');
    } finally {
      setBusy(false);
    }
  };

  // A war is fought under a heavy sky.
  useMood('storm');
  // Everyone seated but the host votes on the map, the catastrophe and the start; the host's
  // tap is the decision.
  const ballot = (key: 'mode' | 'map' | 'catastrophe' | 'start'): Ballot => {
    const votes: Record<string, number[]> = {};
    view.votes.forEach((vote, slot) => {
      const option = vote[key];
      if (option !== undefined) (votes[option] ??= []).push(slot);
    });
    const voter = view.mySlot !== null && view.mySlot !== 0;
    return {
      votes,
      mine: view.mySlot === null ? null : (view.votes[view.mySlot]?.[key] ?? null),
      ...(voter
        ? { cast: (option) => void run(() => api.voteLobby(view.id, { [key]: option })) }
        : {}),
    };
  };
  const openSeats = view.seats.filter((s) => !s.taken).length;
  const isTiers = view.contest === 'tiers';
  const myListIn = view.mySlot !== null && view.lobbyListSlots.includes(view.mySlot);
  const listValid = normalizeTiersList(list) !== null;
  const humansMissing = view.seats.filter(
    (s) => s.taken && !s.isBot && !view.lobbyListSlots.includes(s.slot),
  ).length;

  return (
    <main className="panel">
      <h2>
        Lobby — {view.playerCount - openSeats}/{view.playerCount} seated
      </h2>
      <GameSetup view={view} onChanged={onChanged} />
      <LobbyInvite
        gameId={view.id}
        isHost={view.mySlot === 0}
        seated={view.seats.filter((s) => s.taken).map((s) => s.name)}
      />
      {view.mapId !== null && (
        <>
          <h3 className="setup-head tone-mode">The game</h3>
          <ModeChooser
            presetId={view.presetId ?? view.contest}
            canChange={view.mySlot === 0}
            busy={busy}
            onChange={(presetId) => void run(() => api.updateConfig(view.id, { presetId }))}
            ballot={ballot('mode')}
          />
          <h3 className="setup-head tone-map">The map</h3>
          <MapChooser
            mapId={view.mapId}
            canChange={view.mySlot === 0}
            busy={busy}
            onChange={(mapId) => void run(() => api.updateConfig(view.id, { mapId }))}
            ballot={ballot('map')}
          />
          <h3 className="setup-head tone-start">How it starts</h3>
          <ScenarioChooser
            mapId={view.mapId}
            scenarioId={view.map.scenario?.id ?? null}
            seats={view.playerCount}
            canChange={view.mySlot === 0}
            busy={busy}
            onChange={(scenario) => void run(() => api.updateConfig(view.id, { scenario }))}
            ballot={ballot('start')}
          />
          <h3 className="setup-head tone-disaster">The catastrophe</h3>
          <CatastropheChooser
            mapId={view.mapId}
            catastropheId={view.map.catastrophe?.id ?? null}
            canChange={view.mySlot === 0}
            busy={busy}
            onChange={(catastrophe) => void run(() => api.updateConfig(view.id, { catastrophe }))}
            ballot={ballot('catastrophe')}
          />
          <h3 className="setup-head tone-place">Your place</h3>
          <h3 className="start-title">
            {view.mySlot === null
              ? 'Where everyone wants to start'
              : view.myChoices.length === 0
                ? view.map.scenario !== undefined
                  ? 'Who do you want to be?'
                  : 'Where do you want to start?'
                : `Your start: ${powerAt(view.map, view.myChoices[0] as number) ?? view.map.territories[view.myChoices[0] as number]?.name ?? ''}`}
          </h3>
          {/* Who is served first if two want the same place: the seats, in a row. */}
          <ol className="draft-order" aria-label="Who gets first pick if two want the same place">
            {view.draftOrder.map((slot) => (
              <li key={slot} className={slot === view.mySlot ? 'is-me' : undefined}>
                <span className="seat-dot" style={{ background: playerColor(slot) }} />
                {view.seats[slot]?.taken ? (view.seats[slot]?.name.split(/\s+/)[0] ?? '') : 'open'}
              </li>
            ))}
          </ol>
          <div className="map-wrap">
            <StartPicker
              map={view.map}
              seats={view.seats.map((s) => (s.taken ? s.name : null))}
              picks={view.picks}
              choices={view.myChoices}
              mySlot={view.mySlot}
              busy={busy}
              onChoose={(territories) => void run(() => api.pickStart(view.id, territories))}
            />
          </div>
          <h3 className="setup-head tone-how">How it works</h3>
          <p className="muted hint">One turn, filmed. It takes 80 seconds.</p>
          <HowToVideo />
          <HowToPlay view={view} />
        </>
      )}
      <ul className="seat-list">
        {view.seats.map((seat) => (
          <li key={seat.slot} className="seat">
            <span className="seat-dot" style={{ background: playerColor(seat.slot) }} />
            {seat.taken ? (
              <span>
                {seat.name}
                {seat.isBot ? ' (bot)' : ''}
                {seat.slot === view.mySlot ? ' — you' : ''}
                {view.mapId !== null && !seat.isBot && (
                  <span className="muted">
                    {' '}
                    · {view.map.territories[view.picks[seat.slot] ?? -1]?.name ?? 'still choosing'}
                  </span>
                )}
                {isTiers && !seat.isBot && (
                  <span className={view.lobbyListSlots.includes(seat.slot) ? 'concord' : 'muted'}>
                    {view.lobbyListSlots.includes(seat.slot) ? ' ✓ list in' : ' — writing list'}
                  </span>
                )}
              </span>
            ) : (
              <span className="muted">open seat</span>
            )}
          </li>
        ))}
      </ul>

      {isTiers && view.mySlot !== null && (
        <div className="tiers-editor">
          <h3>Your first tier list — {view.tiersTopic}</h3>
          <p className="muted">
            Rank honestly, A best to F worst. Rivals will try to guess your order — being readable
            pays you both.
          </p>
          {TIER_LABELS.map((label, i) => (
            <label key={label} className="tier-row">
              <span className="tier-label">{label}</span>
              <input
                value={list[i]}
                disabled={busy || myListIn}
                onChange={(e) => setList(list.map((v, j) => (j === i ? e.target.value : v)))}
              />
            </label>
          ))}
          {!myListIn ? (
            <button
              disabled={busy || !listValid}
              onClick={() => void run(() => api.submitLobbyList(view.id, list))}
            >
              Submit list
            </button>
          ) : (
            <p className="concord">List submitted — waiting on the rest of the table.</p>
          )}
        </div>
      )}

      <p className="muted">Invite friends by sharing this page&rsquo;s URL.</p>
      {error !== null && <p className="error">{error}</p>}

      <div className="form-row">
        {view.mySlot === null && openSeats > 0 && (
          <button disabled={busy} onClick={() => void run(() => api.join(view.id))}>
            Take a seat
          </button>
        )}
        {view.mySlot === 0 && (
          <button
            disabled={busy || (isTiers && humansMissing > 0)}
            title={
              isTiers && humansMissing > 0
                ? 'waiting for tier lists from seated players'
                : undefined
            }
            onClick={() => void run(() => api.start(view.id))}
          >
            Start now — fill empty seats with bots
          </button>
        )}
        {view.mySlot === 0 && <DeleteGame gameId={view.id} />}
      </div>
    </main>
  );
}
