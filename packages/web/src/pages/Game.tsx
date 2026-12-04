import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { emptyOrders, inContest } from '@www/engine';
import type { OrderSet, TerritoryId } from '@www/engine';
import type { WarGameView } from '@www/server/api-types';

import { GameHud } from '../game/GameHud.js';
import { House } from '../game/House.js';
import { HowCombatWorks } from '../game/HowCombatWorks.js';
import { HowToVideoPanel } from '../game/HowToVideo.js';
import { HowToWin } from '../game/HowToWin.js';
import { LookNote } from '../game/LookNote.js';
import { mapClick } from '../game/mapClick.js';
import { MapView } from '../game/MapView.js';
import { withMove } from '../game/draft.js';
import { ForecastBox } from '../game/ForecastBox.js';
import { DeleteGame } from '../game/DeleteGame.js';
import { ResolveNow } from '../game/ResolveNow.js';
import { OrdersPanel, type EntryMode } from '../game/OrdersPanel.js';
import { TiersPanel, emptyTiers } from '../game/TiersPanel.js';
import { Replay } from '../game/Replay.js';
import { ReportView } from '../game/ReportView.js';
import { useGame, type UseGame } from '../useGame.js';
import { PartyGame } from '../party/PartyGame.js';
import { SacreGame } from '../sacre/SacreGame.js';
import { Lobby } from './Lobby.js';

const AUTOSAVE_MS = 800;

export function Game() {
  const { id } = useParams<{ id: string }>();
  if (id === undefined) throw new Error('missing game id');
  return <GameInner key={id} id={id} />;
}

/**
 * The fork between the two games, above everything war-shaped.
 *
 * `kind` is read with a `?? 'war'` fallback for the same reason `contest` is —
 * Cloud Run deploys ahead of Hosting, so a tab loaded before this shipped keeps
 * its old bundle and a document written by the new server must still render.
 */
function GameInner({ id }: { id: string }) {
  const game = useGame(id);
  if (game.view === null) {
    return <main className="panel">{game.error ?? 'Loading…'}</main>;
  }
  if (game.view.kind === 'cards') {
    return <SacreGame view={game.view} act={game.refresh} id={id} />;
  }
  if (game.view.kind === 'party') {
    return <PartyGame view={game.view} act={game.refresh} id={id} />;
  }
  return (
    <WarGame
      view={game.view}
      error={game.error}
      refresh={game.refresh}
      saveOrders={game.saveOrders}
    />
  );
}

function WarGame({
  view,
  error,
  refresh,
  saveOrders,
}: {
  view: WarGameView;
  error: string | null;
  refresh: () => Promise<unknown>;
  saveOrders: UseGame['saveOrders'];
}) {
  const [draft, setDraft] = useState<OrderSet | null>(null);
  const [selected, setSelected] = useState<TerritoryId | null>(null);
  // A place being looked at, to see what it borders. Never the source of an order.
  const [looking, setLooking] = useState<TerritoryId | null>(null);
  const [mode, setMode] = useState<EntryMode>('deploy');
  // '' while the player has the field cleared mid-edit; treated as 1 on use.
  const [moveCount, setMoveCount] = useState<number | ''>(1);
  const [warnings, setWarnings] = useState<string[]>([]);
  // The paper lands open the first time you see a turn's report, and stays folded after.
  // Worked out from which turn was last read, not set by an effect, so a new turn's paper
  // opens itself the moment it arrives.
  const paperKey = `paper-read:${view.id}`;
  const paperTurn = view.latestReport?.turn ?? null;
  const [readTurn, setReadTurn] = useState<number | null>(() => {
    try {
      const stored = localStorage.getItem(paperKey);
      return stored === null ? null : Number(stored);
    } catch {
      return null;
    }
  });
  const [reopened, setReopened] = useState(false);
  const showReport = paperTurn !== null && (readTurn !== paperTurn || reopened);
  const foldPaper = () => {
    setReadTurn(paperTurn);
    setReopened(false);
    try {
      if (paperTurn !== null) localStorage.setItem(paperKey, String(paperTurn));
    } catch {
      // Storage blocked: the paper just opens again next time.
    }
  };
  const draftTurn = useRef<number | null>(null);
  const dirty = useRef(false);

  // Re-seed the draft at first load and at every turn boundary.
  useEffect(() => {
    if (view.mySlot === null || view.state === null) return;
    if (draftTurn.current === view.turn) return;
    draftTurn.current = view.turn;
    dirty.current = false;
    // Copy — myOrders is owned by useGame state and must not be mutated.
    const base = { ...(view.myOrders ?? emptyOrders(view.mySlot)) };
    if (view.contest === 'tiers' && base.tiers === undefined) base.tiers = emptyTiers();
    setDraft(base);
    setSelected(null);
    setLooking(null);
    setWarnings([]);
    setReopened(false);
  }, [view]);

  // Debounced autosave of dirty drafts while unlocked.
  useEffect(() => {
    if (draft === null || view.myLocked || !dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      void saveOrders(draft, false).then(setWarnings);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [draft, view, saveOrders]);

  if (view.status === 'lobby') {
    return <Lobby view={view} onChanged={refresh} />;
  }

  const state = view.state;
  if (state === null) return <main className="panel">Loading…</main>;
  const mySlot = view.mySlot;
  // Same predicate the engine scores with and the server accepts on, so the
  // panel cannot offer a seat something resolution would throw away — or hide
  // one it is still waiting for.
  const stillContesting =
    mySlot !== null && view.contest === 'tiers' && inContest(state, mySlot, view.rules);

  const changeDraft = (next: OrderSet) => {
    dirty.current = true;
    setDraft(next);
  };

  const onTerritoryClick = (tid: TerritoryId) => {
    const canOrder =
      draft !== null && mySlot !== null && !view.myLocked && view.status === 'active';
    const click = mapClick({
      tid,
      canOrder,
      mine: mySlot !== null && state.owner[tid] === mySlot,
      mode,
      selected,
      looking,
      reach: selected === null ? [] : (view.map.adjacency[selected] ?? []),
    });
    if (click.kind === 'look') {
      setLooking(click.at);
      setSelected(null);
      return;
    }
    setLooking(null);
    if (click.kind === 'source') {
      setSelected(click.at);
      return;
    }
    if (draft === null || mySlot === null) return;
    if (click.kind === 'deploy') {
      const deployed = draft.deploys.reduce((sum, d) => sum + d.count, 0);
      if (state.income[mySlot] - deployed <= 0) return;
      const existing = draft.deploys.findIndex((d) => d.to === tid);
      const deploys =
        existing === -1
          ? [...draft.deploys, { to: tid, count: 1 }]
          : draft.deploys.map((d, i) => (i === existing ? { ...d, count: d.count + 1 } : d));
      changeDraft({ ...draft, deploys });
      return;
    }
    const max = Math.max(1, state.armies[click.from]);
    const count = Math.min(Math.max(1, moveCount === '' ? 1 : moveCount), max);
    changeDraft(withMove(draft, click.from, click.to, count));
    setSelected(null);
  };

  const finished = view.status === 'finished';

  return (
    <main className="game-layout">
      {/* A finished game opens on its replay: the whole war, played back. */}
      {finished && (
        <div className="paper-wrap">
          <Replay view={view} />
        </div>
      )}
      {showReport && !finished && view.latestReport !== null && (
        <div className="paper-wrap">
          <ReportView view={view} map={view.map} report={view.latestReport} />
          <button type="button" className="paper-fold" onClick={foldPaper}>
            Fold it away
          </button>
        </div>
      )}
      <div className="map-wrap">
        <GameHud view={view} state={state} />
        {view.map.seats !== undefined && (
          <House
            map={view.map}
            state={state}
            rules={view.rules}
            names={view.seats.map((s) => s.name)}
          />
        )}
        <ForecastBox state={state} map={view.map} rules={view.rules} />
        <MapView
          map={view.map}
          state={state}
          rules={view.rules}
          mySlot={mySlot}
          selected={selected}
          looking={looking}
          mode={mode}
          onTerritoryClick={onTerritoryClick}
        />
        <LookNote map={view.map} state={state} names={view.seats.map((s) => s.name)} at={looking} />
        <p className="muted hint map-key">
          Number = armies stationed there · ★ = capital · a gold skyline = a city, worth an extra
          army a turn · a blue line or a row of peaks on a border = a river or mountains, where an
          attack across loses a quarter of its strength · gold outline = yours · grey = neutral
          garrisons that defend and grow over time · ⚓ = sea-lane port · click any place, yours or
          not, to see what it borders and where its sea lanes go · heavy seams divide regions ·
          beaded ridges are impassable — bordering lands you cannot march across · hatched land is
          taken by {view.map.catastrophe?.name.replace(/^The /, 'the ') ?? 'the storm'} when this
          turn resolves · water is land it has already taken.
        </p>
        <HowToVideoPanel />
        <HowToWin view={view} state={state} map={view.map} />
        <HowCombatWorks
          contest={view.contest}
          tiersPayout={view.rules.tiersPayout}
          plunderIncome={view.rules.plunderIncome}
        />
        {error !== null && <p className="error">{error}</p>}
      </div>

      <div className="side">
        {finished ? (
          view.latestReport !== null && (
            <ReportView view={view} map={view.map} report={view.latestReport} />
          )
        ) : (
          <>
            {mySlot !== null && state.status[mySlot] !== 'active' && !stillContesting ? (
              <p className="panel muted">
                You were {state.status[mySlot]} on turn {state.eliminatedTurn[mySlot] ?? '?'} —
                spectating.
              </p>
            ) : mySlot !== null && state.status[mySlot] !== 'active' && draft !== null ? (
              // Landless, but not out: the armies are gone and the tier list is
              // not. Reads still pay the coalition, so this seat keeps the panel
              // that carries them and loses only the one it has no use for.
              <>
                <p className="panel muted">
                  You lost your last province on turn {state.eliminatedTurn[mySlot] ?? '?'} — but
                  you are still in the contest. Your list and your reads pay the coalition, and
                  whoever still holds ground spends them.
                </p>
                <TiersPanel view={view} state={state} draft={draft} onDraftChange={changeDraft} />
                <div className="panel lock-row">
                  <button
                    className={view.myLocked ? 'unlock-btn' : 'lock-btn'}
                    onClick={() => {
                      if (draft !== null) void saveOrders(draft, !view.myLocked).then(setWarnings);
                    }}
                  >
                    {view.myLocked ? 'Locked in — unlock to edit' : 'Lock in your reads'}
                  </button>
                  <span className="muted hint">
                    The turn waits for your reads the same as anyone else&rsquo;s.
                  </span>
                </div>
              </>
            ) : mySlot !== null && draft !== null ? (
              <>
                <OrdersPanel
                  view={view}
                  state={state}
                  map={view.map}
                  draft={draft}
                  mode={mode}
                  moveCount={moveCount}
                  selected={selected}
                  warnings={warnings}
                  onModeChange={setMode}
                  onMoveCountChange={setMoveCount}
                  onDraftChange={changeDraft}
                  onLock={() => {
                    if (draft !== null) void saveOrders(draft, true).then(setWarnings);
                  }}
                  onUnlock={() => {
                    if (draft !== null) void saveOrders(draft, false).then(setWarnings);
                  }}
                />
                {view.contest === 'tiers' && (
                  <TiersPanel view={view} state={state} draft={draft} onDraftChange={changeDraft} />
                )}
              </>
            ) : (
              <p className="panel muted">Spectating.</p>
            )}
            {view.latestReport !== null && (
              <div className="panel">
                <button onClick={() => (showReport ? foldPaper() : setReopened(true))}>
                  {showReport ? 'Fold the paper' : 'Read the paper'}
                </button>
              </div>
            )}
            {mySlot === 0 && (
              <div className="panel host-tools">
                {view.status === 'active' && (
                  <ResolveNow gameId={view.id} onResolved={() => void refresh()} />
                )}
                <DeleteGame gameId={view.id} />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
