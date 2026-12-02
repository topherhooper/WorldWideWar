import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { GameSummaryView } from '@www/server/api-types';
import { presetById } from '@www/engine';

import { api, ApiError } from '../api.js';
import { formatRemaining } from '../format.js';
import { moodOf, Scene, sceneFor, useMood } from '@www/site/scenes';
import { modes, type Mode } from './modes.js';
import { useNow } from '@www/site/time';

/** What a game in the list is called: its mode, since games have no names of their own. */
function gameName(g: GameSummaryView): string {
  if (g.kind === 'party') return 'Mystery party';
  if (g.kind === 'cards') return 'S.A.C.R.E. Bleu!';
  return (g.presetId != null ? presetById(g.presetId)?.name : undefined) ?? 'War';
}

/** Where a game stands, in a few words. */
function gameStatus(g: GameSummaryView): string {
  if (g.status === 'lobby') {
    return g.kind === 'party'
      ? `${g.seatsFilled} coming`
      : `Lobby ${g.seatsFilled}/${g.playerCount}`;
  }
  if (g.status === 'finished') return 'Finished';
  if (g.kind === 'party') {
    // A dealt-but-unrung party has no round yet: the invitation is out and the evening has
    // not started.
    return g.turn === 0 ? 'Invitations sent' : `Round ${g.turn}`;
  }
  return g.kind === 'cards' ? `Round ${g.turn} of 8` : `Turn ${g.turn}`;
}

const startedOn = (g: GameSummaryView): string | null =>
  g.createdAt == null
    ? null
    : new Date(g.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const myMove = (g: GameSummaryView): boolean =>
  g.status === 'active' && g.kind === 'war' && !g.myLocked && g.mySlot !== null;

/** Newest first, with the games waiting on this player ahead of everything. */
function byUrgency(a: GameSummaryView, b: GameSummaryView): number {
  return (
    Number(myMove(b)) - Number(myMove(a)) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
  );
}

function GameRow({ g, now }: { g: GameSummaryView; now: number }) {
  const started = startedOn(g);
  return (
    <li>
      <Link to={`/g/${g.id}`} className="game-card">
        <span className="game-card-status">{gameName(g)}</span>
        <span>{gameStatus(g)}</span>
        {g.status === 'active' && g.deadlineAt !== null && (
          <span className="muted">{formatRemaining(g.deadlineAt, now)}</span>
        )}
        {started !== null && <span className="muted">started {started}</span>}
        {myMove(g) && <span className="badge-due">orders due</span>}
      </Link>
    </li>
  );
}

/** The scene a mode is drawn with: the game's own. */
const sceneOf = (mode: Mode) =>
  sceneFor({
    kind: mode.request.kind ?? 'war',
    mode: mode.request.kind === 'party' ? (mode.request.mode ?? null) : null,
  });

const MODES = modes();
const GROUPS = [...new Set(MODES.map((m) => m.group))];

/**
 * What a game is and how it runs, shown when its card is picked. Nothing is created until
 * the button here is pressed.
 */
function ModeAbout({
  mode,
  creating,
  onCreate,
  onBack,
}: {
  mode: Mode;
  creating: boolean;
  onCreate: () => void;
  onBack: () => void;
}) {
  return (
    <section className="panel mode-about" aria-labelledby="mode-about-name">
      <div className="scene-head">
        <Scene name={sceneOf(mode)} />
      </div>
      <button type="button" className="link" onClick={onBack}>
        ‹ All games
      </button>
      <h2 id="mode-about-name">{mode.name}</h2>
      <p className="mode-about-blurb">{mode.blurb}</p>
      <p className="mode-about-facts">{mode.facts}</p>
      <h3>How it runs</h3>
      <ol className="mode-steps">
        {mode.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="mode-about-go">
        <button type="button" className="primary" disabled={creating} onClick={onCreate}>
          Create a lobby
        </button>
        <span className="muted">
          You get a link to send. Nothing starts until you say so in the lobby.
        </span>
      </div>
    </section>
  );
}

export function Home() {
  const [gamesList, setGamesList] = useState<GameSummaryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** The mode whose explanation is open, by id. */
  const [picked, setPicked] = useState<string | null>(null);
  const navigate = useNavigate();
  const now = useNow();

  useEffect(() => {
    api
      .listGames()
      .then(setGamesList)
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'failed to load games'),
      );
  }, []);

  const create = async (mode: Mode) => {
    setCreating(true);
    try {
      const { id } = await api.createGame(mode.request);
      await navigate(`/g/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to create game');
      setCreating(false);
    }
  };

  const going = (gamesList ?? []).filter((g) => g.status !== 'finished').sort(byUrgency);
  const finished = (gamesList ?? []).filter((g) => g.status === 'finished').sort(byUrgency);
  const about = MODES.find((m) => m.id === picked) ?? null;
  // Reading about a game puts the page in that game's weather.
  useMood(about !== null ? moodOf(sceneOf(about)) : 'day');

  return (
    <main>
      {/* What is already going comes first: it is why most visits happen. */}
      {(gamesList === null || gamesList.length > 0 || error !== null) && (
        <section className="panel">
          <h2>Your games</h2>
          {error !== null && <p className="error">{error}</p>}
          {gamesList === null && error === null && <p className="muted">Loading…</p>}
          {gamesList !== null && going.length === 0 && finished.length > 0 && (
            <p className="muted">Nothing going right now.</p>
          )}
          {going.length > 0 && (
            <ul className="game-list">
              {going.map((g) => (
                <GameRow key={g.id} g={g} now={now} />
              ))}
            </ul>
          )}
          {finished.length > 0 && (
            <details className="finished-games">
              <summary>Finished ({finished.length})</summary>
              <ul className="game-list">
                {finished.map((g) => (
                  <GameRow key={g.id} g={g} now={now} />
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {about !== null ? (
        <ModeAbout
          mode={about}
          creating={creating}
          onCreate={() => void create(about)}
          onBack={() => setPicked(null)}
        />
      ) : (
        <section className="panel">
          <h2>Start something</h2>
          <p className="muted">Pick one to see how it works.</p>

          {/* Grouped by kind of game, but each mode is still its own card and says what it is
              without leaning on the card beside it: the grid is scanned, not read in order. */}
          {GROUPS.map((group) => (
            <div key={group} className="mode-group">
              <h3>{group}</h3>
              <div className="preset-grid">
                {MODES.filter((m) => m.group === group).map((mode) => (
                  <button
                    key={mode.id}
                    data-testid={mode.id}
                    className="preset-card"
                    onClick={() => setPicked(mode.id)}
                  >
                    <strong>{mode.name}</strong>
                    <span>{mode.blurb}</span>
                    <span className="muted">{mode.facts}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
