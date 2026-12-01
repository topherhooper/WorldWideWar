import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import type { CreateGameRequest, GameSummaryView } from '@www/server/api-types';
import { PRESETS, presetById, type GamePreset } from '@www/engine';

import { api, ApiError } from '../api.js';
import { formatRemaining } from '../format.js';
import { useNow } from '@www/site/time';

const formatTurnMinutes = (minutes: number): string =>
  minutes % 1440 === 0 && minutes >= 1440
    ? `${minutes / 1440}d`
    : minutes % 60 === 0 && minutes >= 60
      ? `${minutes / 60}h`
      : `${minutes}m`;

/** How long a game takes and how often it asks for you: "about 10 days · a turn a day". */
function pace(preset: GamePreset): string {
  const { defaultTurnCap: turns, defaultTurnMinutes: minutes } = preset;
  if (minutes === 1440) return `about ${turns} days · a turn a day`;
  if (minutes === 60) return `about ${turns} hours · a turn an hour`;
  return `${turns} turns · ${formatTurnMinutes(minutes)} a turn`;
}

// The war's variants, each next to the one it is a variant of. A preset this list does not
// know still shows, after the ones it does.
const WAR_ORDER = ['pact', 'pact-blitz', 'tiers', 'tiers-v2', 'survival'];
const warPresets = (): GamePreset[] =>
  [...PRESETS].sort((a, b) => {
    const [i, j] = [WAR_ORDER.indexOf(a.id), WAR_ORDER.indexOf(b.id)];
    return (i < 0 ? WAR_ORDER.length : i) - (j < 0 ? WAR_ORDER.length : j);
  });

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

/** One kind of game: a heading and its modes. Every mode is still a card that stands alone. */
function ModeGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mode-group">
      <h3>{title}</h3>
      <div className="preset-grid">{children}</div>
    </div>
  );
}

export function Home() {
  const [gamesList, setGamesList] = useState<GameSummaryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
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

  const create = async (req: CreateGameRequest) => {
    setCreating(true);
    try {
      const { id } = await api.createGame(req);
      await navigate(`/g/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to create game');
      setCreating(false);
    }
  };

  const going = (gamesList ?? []).filter((g) => g.status !== 'finished').sort(byUrgency);
  const finished = (gamesList ?? []).filter((g) => g.status === 'finished').sort(byUrgency);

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

      <section className="panel">
        <h2>Start something</h2>
        <p className="muted">Pick one. Players and pace get set in the lobby.</p>

        {/* Grouped by kind of game, but each mode is still its own card and says what it is
            without leaning on the card beside it: the grid is scanned, not read in order. */}
        <ModeGroup title="Take over the map">
          {warPresets().map((preset) => (
            <button
              key={preset.id}
              data-testid={`preset-${preset.id}`}
              className="preset-card"
              disabled={creating}
              onClick={() => void create({ presetId: preset.id })}
            >
              <strong>{preset.name}</strong>
              <span>{preset.tagline}</span>
              <span className="muted">{pace(preset)}</span>
            </button>
          ))}
        </ModeGroup>

        <ModeGroup title="An evening together">
          <button
            data-testid="dinner-party"
            className="preset-card"
            disabled={creating}
            onClick={() => void create({ kind: 'party', mode: 'traitor' })}
          >
            <strong>Dinner Party Mystery</strong>
            <span>
              A whodunit for the table. Sleeping Beauty: one grown-up here secretly laid the curse,
              and everyone else works out who.
            </span>
            <span className="muted">3&ndash;20 guests · one evening</span>
          </button>
          <button
            data-testid="bedtime-party"
            className="preset-card"
            disabled={creating}
            onClick={() => void create({ kind: 'party', mode: 'together' })}
          >
            <strong>Bedtime Mystery</strong>
            <span>
              Sleeping Beauty, solved together in ten minutes. Nobody here laid the curse, so the
              kids can play.
            </span>
            <span className="muted">from 2 people · about ten minutes</span>
          </button>
        </ModeGroup>

        <ModeGroup title="Cards">
          <button
            data-testid="sacre"
            className="preset-card"
            disabled={creating}
            onClick={() => void create({ kind: 'cards' })}
          >
            <strong>S.A.C.R.E. Bleu!</strong>
            <span>Score, Advertise, Cycle, Return or Exchange — build a run, win the table.</span>
            <span className="muted">2&ndash;7 players · 8 rounds · everyone at once</span>
          </button>
        </ModeGroup>
      </section>
    </main>
  );
}
