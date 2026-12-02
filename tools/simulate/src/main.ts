/**
 * The balance harness.
 *
 *   pnpm sim -- --games 2000 --players 6
 *
 * Plays seeded bot games and reports whether the design still holds: fair
 * seats, fast games, a betrayal rate that means the dilemma has teeth, and a
 * shared-win rate low enough that a table cannot coast into a condominium.
 *
 * Exits non-zero on a failed gate so CI can depend on it.
 *
 * `--workers N` plays the games in N processes at once. A game is a pure function of its
 * seed, and the summaries are put back in order before anything is counted, so the report
 * is the same to the last digit as with one; only the clock changes.
 */

import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';

import {
  DEFAULT_RULES,
  playBotGame,
  presetById,
  presetRules,
  type Difficulty,
  type GameSummary,
} from '@www/engine';
import { aggregate, formatReport, gatesFor } from './report.js';

interface Options {
  games: number;
  players: number[];
  difficulty: Difficulty;
  seedPrefix: string;
  strict: boolean;
  verbose: boolean;
  /** Preset id to play under; null means the legacy `rulesFor` tuning. */
  preset: string | null;
  /** How many processes play the games. */
  workers: number;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    games: 200,
    players: [6],
    difficulty: 'normal',
    seedPrefix: 'sim',
    strict: true,
    verbose: false,
    preset: null,
    workers: 1,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    // `pnpm sim -- --games 800` forwards a bare `--` through to us, which is
    // the invocation the README and CI both use.
    if (arg === '--') continue;
    switch (arg) {
      case '--games':
        options.games = Number(value);
        i++;
        break;
      case '--players':
        options.players = value.split(',').map((v) => Number(v.trim()));
        i++;
        break;
      case '--difficulty':
        options.difficulty = value as Difficulty;
        i++;
        break;
      case '--prefix':
        options.seedPrefix = value;
        i++;
        break;
      case '--preset':
        options.preset = value;
        i++;
        break;
      case '--workers':
        // `auto` is one per core.
        options.workers = value === 'auto' ? availableParallelism() : Number(value);
        i++;
        break;
      case '--no-gates':
        options.strict = false;
        break;
      case '--verbose':
        options.verbose = true;
        break;
      case '--help':
        console.log(
          'usage: pnpm sim -- [--games N] [--players 4,6,12] [--difficulty easy|normal|hard]\n' +
            '                  [--preset pact|tiers|pact-blitz|tiers-v2|survival]\n' +
            '                  [--prefix S] [--workers N|auto] [--no-gates] [--verbose]',
        );
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

/** What a worker is asked to play: these game numbers at this table size. */
interface Batch {
  playerCount: number;
  indices: number[];
  seedPrefix: string;
  difficulty: Difficulty;
  preset: string | null;
}

function playBatch(batch: Batch): GameSummary[] {
  const preset = batch.preset !== null ? presetById(batch.preset) : null;
  const rules =
    preset !== null ? presetRules(preset, batch.playerCount, preset.defaultTurnCap) : undefined;
  return batch.indices.map((i) =>
    playBotGame({
      seed: `${batch.seedPrefix}-${batch.playerCount}-${i}`,
      playerCount: batch.playerCount,
      difficulty: batch.difficulty,
      // Spread rather than pass `undefined`: exactOptionalPropertyTypes
      // draws a distinction between absent and explicitly undefined.
      ...(rules !== undefined ? { rules } : {}),
    }),
  );
}

/**
 * Plays `games` games in `workers` copies of this script and returns the summaries in game
 * order. The games are dealt round the workers like cards, so each gets a fair share of the
 * long ones.
 */
async function playInWorkers(options: Options, playerCount: number): Promise<GameSummary[]> {
  const hands = Array.from({ length: options.workers }, (_, w) =>
    Array.from({ length: options.games }, (_, i) => i).filter((i) => i % options.workers === w),
  ).filter((hand) => hand.length > 0);
  const played = await Promise.all(
    hands.map(
      (indices) =>
        new Promise<GameSummary[]>((resolve, reject) => {
          // The same script, under the same loader (tsx), told by its environment that it
          // is a worker.
          const child = fork(process.argv[1] as string, [], {
            env: { ...process.env, SIM_WORKER: '1' },
          });
          let answer: GameSummary[] | null = null;
          child.on('message', (message) => {
            answer = message as GameSummary[];
          });
          child.on('error', reject);
          child.on('exit', (code) => {
            if (answer === null) reject(new Error(`a sim worker exited ${code} with no result`));
            else resolve(answer);
          });
          const batch: Batch = {
            playerCount,
            indices,
            seedPrefix: options.seedPrefix,
            difficulty: options.difficulty,
            preset: options.preset,
          };
          child.send(batch);
        }),
    ),
  );
  const summaries = new Array<GameSummary>(options.games);
  hands.forEach((indices, w) => {
    indices.forEach((index, k) => {
      summaries[index] = (played[w] as GameSummary[])[k] as GameSummary;
    });
  });
  return summaries;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!Number.isInteger(options.workers) || options.workers < 1) {
    console.error('--workers takes a whole number, 1 or more, or auto');
    process.exit(2);
  }
  let failures = 0;

  // Without --preset the harness stays on the legacy `rulesFor` tuning the
  // gates were calibrated against; with it, games get exactly what a new lobby
  // of that preset would get.
  const preset = options.preset !== null ? presetById(options.preset) : null;
  if (options.preset !== null && preset === null) {
    console.error(`unknown preset: ${options.preset}`);
    process.exit(2);
  }

  for (const playerCount of options.players) {
    const started = Date.now();
    const rules =
      preset !== null ? presetRules(preset, playerCount, preset.defaultTurnCap) : undefined;
    const batch: Batch = {
      playerCount,
      indices: Array.from({ length: options.games }, (_, i) => i),
      seedPrefix: options.seedPrefix,
      difficulty: options.difficulty,
      preset: options.preset,
    };
    const summaries =
      options.workers > 1 ? await playInWorkers(options, playerCount) : playBatch(batch);

    const elapsed = Date.now() - started;
    const stats = aggregate(summaries);
    const gates = gatesFor(stats, rules?.turnCap ?? DEFAULT_RULES.turnCap);

    console.log(`\n${'='.repeat(72)}`);
    if (preset !== null) {
      console.log(`preset ${preset.id} (turn cap ${preset.defaultTurnCap})`);
    }
    console.log(formatReport(stats, gates));
    console.log(
      `\n  ${elapsed}ms for ${options.games} games ` +
        `(${(elapsed / options.games).toFixed(1)}ms each)`,
    );

    if (options.verbose) {
      const longest = [...summaries].sort((a, b) => b.turns - a.turns)[0];
      const shortest = [...summaries].sort((a, b) => a.turns - b.turns)[0];
      console.log(`\n  longest  ${longest.seed}: ${longest.turns} turns, ${longest.kind}`);
      console.log(`  shortest ${shortest.seed}: ${shortest.turns} turns, ${shortest.kind}`);
    }

    failures += gates.filter((gate) => !gate.ok).length;
  }

  if (options.strict && failures > 0) {
    console.error(`\n${failures} gate(s) failed`);
    process.exit(1);
  }
}

if (process.env.SIM_WORKER === '1') {
  process.once('message', (batch) => {
    process.send?.(playBatch(batch as Batch), () => process.exit(0));
  });
} else {
  void main();
}
