import type { InviteGameView } from '@www/server/api-types';
import { siteUrl } from '@www/site/sites';

/**
 * What an invitation says about the game it is for. Play has the full explanations
 * (packages/web/src/pages/modes.ts); a guest reading an invite needs three things only: what
 * it is called, what kind of evening it is, and what to bring.
 */
export interface GameBlurb {
  name: string;
  /** One sentence a guest who has never heard of it can picture. */
  blurb: string;
  /** What to do before or on the night. */
  bring: string;
  /** True when every guest needs a seat of their own before the night. */
  seated: boolean;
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
          seated: true,
        }
      : {
          name: 'Dinner Party Mystery',
          blurb:
            'A whodunit for the whole table. One of us secretly laid the curse on Sleeping Beauty, and the rest work out who over dinner.',
          bring: 'Bring a phone. You get a character, a costume and a secret on the night.',
          seated: true,
        };
  }
  if (game.kind === 'cards') {
    return {
      name: 'S.A.C.R.E. Bleu!',
      blurb: 'A quick card game for the table: build a run, win the round, eight rounds.',
      bring: 'Bring a phone. It is your hand of cards.',
      seated: true,
    };
  }
  return {
    name: (game.presetId !== null ? WAR_NAMES[game.presetId] : undefined) ?? 'A map game',
    blurb:
      'Take over a made-up map a turn at a time. You give your orders in secret, whenever you have a couple of minutes.',
    bring: 'Played on your phone over the days after. Join before it starts.',
    seated: true,
  };
}

/** The game's lobby on Play, where a guest takes a seat. */
export const lobbyUrl = (game: InviteGameView): string => `${siteUrl('play')}/g/${game.id}`;
