import type { InviteGameView } from '@www/server/api-types';
import { siteUrl } from '@www/site/sites';

/**
 * What an invitation says about the game it is for. Play has the full explanations
 * (packages/web/src/pages/modes.ts), written for whoever is making the game. These are for a
 * guest: what it is called, what kind of evening it is, what to bring, and how to play, in
 * the order it happens to them. Change the two together when a game's rules change.
 */
export interface GameBlurb {
  name: string;
  /** One sentence a guest who has never heard of it can picture. */
  blurb: string;
  /** What to do before or on the night. */
  bring: string;
  /** How to play, from a guest's side, in order. */
  steps: string[];
}

// The war's modes by the name Play shows. Kept by hand: Quorum does not depend on the engine.
const WAR_NAMES: Record<string, string> = {
  pact: 'Alliances',
  'pact-blitz': 'Quick Alliances',
  tiers: 'Mind Readers',
  'tiers-v2': 'Quick Mind Readers',
  survival: 'Survive Together',
};

export function describeGame(game: InviteGameView): GameBlurb {
  if (game.kind === 'party') {
    return game.mode === 'together'
      ? {
          name: 'Bedtime Mystery',
          blurb:
            'Sleeping Beauty, solved together in about ten minutes. Nobody here laid the curse, so the kids can play.',
          bring: 'Bring a phone. Little ones share with a grown-up.',
          steps: [
            'When everyone is there, the host deals. Your phone shows your invitation: who you are at the christening, what you wore, and a clue.',
            'Everyone is on the same side. The one who laid the curse is a courtier who already went home.',
            'Go and talk to people. Each of you holds a different piece, and the clues describe the culprit’s costume, never a name.',
            'Little ones hold clues too. They hand theirs over for a small favour, like a low bow or being knighted with a spoon.',
            'Work out which courtier it was before the last candle goes out.',
          ],
        }
      : {
          name: 'Dinner Party Mystery',
          blurb:
            'A whodunit for the whole table. One of us secretly laid the curse on Sleeping Beauty, and the rest work out who over dinner.',
          bring: 'Bring a phone. You get a character, a costume and a secret on the night.',
          steps: [
            'When everyone is there, the host deals. Your phone shows your invitation: who you are at the christening, what you wore, what you can do, and one other guest’s secret.',
            'One grown-up’s invitation says they laid the curse. They tell nobody.',
            'Mingle over dinner. The clues describe the culprit’s costume, never a name, so you solve it by talking to people.',
            'Everything a phone tells you is true, except that the curser may hand over a few things that are not.',
            'Children hold sealed clues the grown-ups need, and give them up for a favour.',
            'Before the last candle goes out, the table argues it out and votes on who did it.',
          ],
        };
  }
  if (game.kind === 'cards') {
    return {
      name: 'S.A.C.R.E. Bleu!',
      blurb: 'A quick card game for the table: build a run, win the round, eight rounds.',
      bring: 'Bring a phone. It is your hand of cards.',
      steps: [
        'Everyone plays at once, around the same table, with a clock on each turn.',
        'On your turn you do one of five things: Score a run of cards in one suit, Advertise a card the table has to beat, Cycle so everyone passes cards along, Return cards to the deck for new ones, or Exchange by taking a card from someone’s hand.',
        'There are eight rounds. In the last, every hand is turned face up.',
        'Highest score wins, and everyone else cries “Sacré bleu!”',
      ],
    };
  }
  return {
    name: (game.presetId !== null ? WAR_NAMES[game.presetId] : undefined) ?? 'A map game',
    blurb:
      'Take over a made-up map a turn at a time. You give your orders in secret, whenever you have a couple of minutes.',
    bring: 'Played on your phone over the days after. Join before it starts.',
    steps: [
      game.presetId === 'survival'
        ? 'Everyone starts on one made-up map, on the same side, while a storm eats it from the edges.'
        : 'Everyone starts with a corner of a made-up map.',
      'Each turn, whenever you have a couple of minutes, you place armies and give orders in secret.',
      game.presetId === 'pact' || game.presetId === 'pact-blitz'
        ? 'You also secretly back one rival. Back each other and you both fight harder.'
        : 'You also write a short secret list and guess what is on the others’ lists. Good guesses help your armies.',
      'When the turn ends, everyone’s orders play out at once and a report says what happened.',
    ],
  };
}

/** The game's lobby on Play, where a guest takes a seat. */
export const lobbyUrl = (game: InviteGameView): string => `${siteUrl('play')}/g/${game.id}`;
