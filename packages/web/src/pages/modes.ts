import type { CreateGameRequest } from '@www/server/api-types';
import { PRESETS, type GamePreset } from '@www/engine';

/**
 * Every game the home page offers, with what a player should know before making one. A card
 * no longer creates a game on click (Topher, 2026-12-02): it opens this explanation, and the
 * lobby is made from there.
 */
export interface Mode {
  /** Also the card's test id. */
  id: string;
  group: 'Take over the map' | 'An evening together' | 'Cards';
  name: string;
  /** One or two sentences: what the game is. */
  blurb: string;
  /** Who and how long, for the small line: "3–20 guests · one evening". */
  facts: string;
  /** How it runs, in order. Short enough to read on a phone without scrolling far. */
  steps: string[];
  request: CreateGameRequest;
}

const formatTurnMinutes = (minutes: number): string =>
  minutes % 1440 === 0 && minutes >= 1440
    ? `${minutes / 1440}d`
    : minutes % 60 === 0 && minutes >= 60
      ? `${minutes / 60}h`
      : `${minutes}m`;

/** How long a game takes and how often it asks for you: "about 10 days · a turn a day". */
export function pace(preset: GamePreset): string {
  const { defaultTurnCap: turns, defaultTurnMinutes: minutes } = preset;
  if (minutes === 1440) return `about ${turns} days · a turn a day`;
  if (minutes === 60) return `about ${turns} hours · a turn an hour`;
  return `${turns} turns · ${formatTurnMinutes(minutes)} a turn`;
}

/** The third step of a war: the secret part, which is what tells the modes apart. */
export function secretStep(preset: GamePreset): string {
  if (preset.contest === 'pact') {
    return 'With your orders you secretly back one rival. Back each other and you both fight harder. Leave someone who backed you and you fight harder still, and the report names you.';
  }
  const guess = "You also write a short secret list and guess what is on the others' lists.";
  if (preset.coop === true) return `${guess} Good guesses earn armies for the whole team.`;
  return preset.tiersPayout === 'income'
    ? `${guess} Good guesses earn you armies; the fights themselves are dice.`
    : `${guess} Good guesses make your armies stronger that turn.`;
}

export function warSteps(preset: GamePreset): string[] {
  const often = preset.defaultTurnMinutes === 1440 ? 'a day' : 'an hour';
  return [
    preset.coop === true
      ? 'Everyone starts on one real map, on the same side: the United States, Europe, Tennessee or the world. A catastrophe from history swallows the map from where it really began, and drives raiders ahead of it.'
      : 'It is played on a real map: the United States, Europe, Tennessee or the world. In the lobby everyone picks where they start. Rivers and mountains are real too, and hard to attack across.',
    `A turn lasts ${often}. Any time in it, you place armies and give orders in secret. It takes a couple of minutes.`,
    secretStep(preset),
    'When the time is up, or once everyone has locked in, all the orders play out at once and a report says what happened.',
    preset.coop === true
      ? `Hold on for ${preset.defaultTurnCap} turns and everyone wins together.`
      : `It ends when someone takes over, or after ${preset.defaultTurnCap} turns, when whoever is ahead wins.`,
  ];
}

// The war's variants, each next to the one it is a variant of. A preset this list does not
// know still shows, after the ones it does.
const WAR_ORDER = ['pact', 'pact-blitz', 'tiers', 'tiers-v2', 'survival'];
export const warPresets = (): GamePreset[] =>
  [...PRESETS].sort((a, b) => {
    const [i, j] = [WAR_ORDER.indexOf(a.id), WAR_ORDER.indexOf(b.id)];
    return (i < 0 ? WAR_ORDER.length : i) - (j < 0 ? WAR_ORDER.length : j);
  });

export const modes = (): Mode[] => [
  ...warPresets().map((preset): Mode => ({
    id: `preset-${preset.id}`,
    group: 'Take over the map',
    name: preset.name,
    blurb: preset.tagline,
    facts: pace(preset),
    steps: warSteps(preset),
    request: { presetId: preset.id },
  })),
  {
    id: 'dinner-party',
    group: 'An evening together',
    name: 'Dinner Party Mystery',
    blurb:
      'A whodunit for the table. Sleeping Beauty: one grown-up here secretly laid the curse, and everyone else works out who.',
    facts: '3–20 guests · one evening',
    steps: [
      'Everyone is in the same room, each on their own phone. It needs three grown-ups or more.',
      'Once the guest list is settled you deal the roles. Each phone becomes a private invitation: a character, a costume, an ability, and one other guest’s secret.',
      'The clues point at the culprit’s costume, never at a name, so the room solves it by talking. Only the curser’s phone can say something untrue.',
      'Children hold sealed clues the grown-ups cannot finish without.',
    ],
    request: { kind: 'party', mode: 'traitor' },
  },
  {
    id: 'bedtime-party',
    group: 'An evening together',
    name: 'Bedtime Mystery',
    blurb:
      'Sleeping Beauty, solved together in ten minutes. Nobody here laid the curse, so the kids can play.',
    facts: 'from 2 people · about ten minutes',
    steps: [
      'Everyone is in the same room, each on a phone, all on the same side.',
      'You deal the roles and each phone becomes an invitation: a character, a costume and a clue.',
      'The culprit is a courtier who already went home. Put the clues together to work out which one.',
    ],
    request: { kind: 'party', mode: 'together' },
  },
  {
    id: 'sacre',
    group: 'Cards',
    name: 'S.A.C.R.E. Bleu!',
    blurb: 'Score, Advertise, Cycle, Return or Exchange — build a run, win the table.',
    facts: '2–7 players · 8 rounds · everyone at once',
    steps: [
      'A live game: everyone plays at the same time, with a clock on each turn. It does not wait a day.',
      'On your turn you pick one of five: Score a same-suit run for points, Advertise a card the table must beat, Cycle so everyone passes cards, Return cards to the deck for new ones, or Exchange by taking a card from someone’s hand.',
      'In round eight every hand and the deck turn face up. Highest score wins.',
    ],
    request: { kind: 'cards' },
  },
];
