import type { InviteGameView } from '@www/server/api-types';
import { siteUrl } from '@www/site/sites';

/**
 * What an invitation or a poll says about the game it is for. The words come from the server
 * (packages/server/src/game-blurbs.ts), so the page and the confirmation mail agree and
 * Quorum keeps no table of games. This only fills the gaps a response from a server one
 * deploy behind would leave.
 */
export interface GameBlurb {
  name: string;
  blurb: string;
  bring: string;
  steps: string[];
}

export function describeGame(game: InviteGameView): GameBlurb {
  const sent = game as Partial<InviteGameView>;
  return {
    name: sent.name ?? 'a game',
    blurb: sent.blurb ?? '',
    bring: sent.bring ?? '',
    steps: sent.steps ?? [],
  };
}

/** The game's lobby on Play, where a guest takes a seat. */
export const lobbyUrl = (game: InviteGameView): string => `${siteUrl('play')}/g/${game.id}`;
