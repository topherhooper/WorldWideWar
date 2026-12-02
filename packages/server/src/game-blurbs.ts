import type { Firestore } from 'firebase-admin/firestore';
import { presetById } from '@www/engine';

import type { InviteGameView } from './api-types.js';
import { HttpError, type AuthedUser } from './games.js';
import {
  games,
  isPartyDoc,
  isSacreDoc,
  parseParty,
  type GameDoc,
  type GameRef,
  type WarGameDoc,
} from './store.js';

/**
 * What an invitation or a poll says about the game it is for, written for a guest: what it is
 * called, what kind of evening it is, what to bring, and how to play in the order it happens
 * to them. It lives on the server so the invitation page and the confirmation mail say the
 * same thing, and so Quorum needs no table of its own. Play keeps the other telling, for
 * whoever is making the game (packages/web/src/pages/modes.ts); change the two together when
 * a game's rules change.
 */

/** Which game a document is, in the few fields an invite or a poll stores. */
export function gameRef(gameId: string, game: GameDoc): GameRef {
  if (isPartyDoc(game)) {
    return { id: gameId, kind: 'party', mode: parseParty(game)?.mode ?? 'traitor', presetId: null };
  }
  if (isSacreDoc(game)) return { id: gameId, kind: 'cards', mode: null, presetId: null };
  return { id: gameId, kind: 'war', mode: null, presetId: (game as WarGameDoc).presetId ?? null };
}

/** The game a host may hang an invite or a poll on: one that exists and that they made. */
export async function hostedGame(
  db: Firestore,
  gameId: string,
  user: AuthedUser,
): Promise<GameRef> {
  const snap = await games(db).doc(gameId).get();
  if (!snap.exists) throw new HttpError(404, 'game not found');
  const game = snap.data() as GameDoc;
  if (game.createdBy !== user.uid) {
    throw new HttpError(403, 'only the host can invite people to a game');
  }
  return gameRef(gameId, game);
}

export function describeGame(ref: GameRef): InviteGameView {
  const base = { id: ref.id, kind: ref.kind, mode: ref.mode, presetId: ref.presetId };
  if (ref.kind === 'party') {
    return ref.mode === 'together'
      ? {
          ...base,
          name: 'Bedtime Mystery',
          blurb:
            'Sleeping Beauty, solved together in about ten minutes. Nobody here laid the curse, so the kids can play.',
          bring: 'Bring a phone. Little ones share with a grown-up.',
          plan: {
            online: false,
            days: null,
            hours: 1,
            startTime: '18:00',
            takes: 'About ten minutes, before bed',
            title: 'Bedtime mystery',
            noteIdeas: [
              'Pyjamas welcome.',
              'Ten minutes, then bed.',
              'One phone for each grown-up.',
            ],
          },
          steps: [
            'When everyone is there, the host deals. Your phone shows your invitation: who you are at the christening, what you wore, and a clue.',
            'Everyone is on the same side. The one who laid the curse is a courtier who already went home.',
            'Go and talk to people. Each of you holds a different piece, and the clues describe the culprit’s costume, never a name.',
            'Little ones hold clues too. They hand theirs over for a small favour, like a low bow or being knighted with a spoon.',
            'Work out which courtier it was before the last candle goes out.',
          ],
        }
      : {
          ...base,
          name: 'Dinner Party Mystery',
          blurb:
            'A whodunit for the whole table. One of us secretly laid the curse on Sleeping Beauty, and the rest work out who over dinner.',
          bring: 'Bring a phone. You get a character, a costume and a secret on the night.',
          plan: {
            online: false,
            days: null,
            hours: 3,
            startTime: '18:30',
            takes: 'One evening, over dinner',
            title: 'Mystery dinner',
            noteIdeas: [
              'Dinner is on us.',
              'Come in costume if you like.',
              'Kids are part of the game.',
              'Bring a phone, charged.',
            ],
          },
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
  if (ref.kind === 'cards') {
    return {
      ...base,
      name: 'S.A.C.R.E. Bleu!',
      blurb: 'A quick card game for the table: build a run, win the round, eight rounds.',
      bring: 'Bring a phone. It is your hand of cards.',
      plan: {
        online: false,
        days: null,
        hours: 2,
        startTime: '19:30',
        takes: 'Eight quick rounds a game',
        title: 'Cards night',
        noteIdeas: [
          'Around the table, phones out.',
          'Cannot make it over? Join on a call.',
          'Bring a snack.',
        ],
      },
      steps: [
        'Everyone plays at once, around the same table, with a clock on each turn.',
        'On your turn you do one of five things: Score a run of cards in one suit, Advertise a card the table has to beat, Cycle so everyone passes cards along, Return cards to the deck for new ones, or Exchange by taking a card from someone’s hand.',
        'There are eight rounds. In the last, every hand is turned face up.',
        'Highest score wins, and everyone else cries “Sacré bleu!”',
      ],
    };
  }
  const preset = ref.presetId !== null ? presetById(ref.presetId) : null;
  const name = preset?.name ?? 'A map game';
  const turns = preset?.defaultTurnCap ?? 10;
  // A turn a day is a game over days; anything faster is one sitting, online.
  const daily = (preset?.defaultTurnMinutes ?? 1440) >= 1440;
  return {
    ...base,
    name,
    blurb:
      'Take over a real map a turn at a time: the United States, Europe or Tennessee. You give your orders in secret, whenever you have a couple of minutes.',
    bring: daily
      ? 'Played on your phone over the days after. Join before it starts.'
      : 'Played on your phone, all in one go. Join before it starts.',
    plan: {
      online: true,
      days: daily ? turns : null,
      hours: daily ? null : turns,
      startTime: daily ? '09:00' : '13:00',
      takes: daily ? 'A couple of minutes a day' : 'A turn an hour, a couple of minutes each',
      title: daily ? `${name}: a ${turns}-day game` : `${name}: one afternoon, online`,
      noteIdeas: [
        'Play from wherever you are.',
        daily
          ? 'One turn a day. Give your orders whenever you have a minute.'
          : 'One turn an hour. Keep your phone nearby.',
        'Trash talk in the group chat is encouraged.',
      ],
    },
    steps: [
      preset?.coop === true
        ? 'Everyone starts on one real map, on the same side, while a catastrophe out of history takes it piece by piece.'
        : 'Join, then name up to three places you would like to start on the map.',
      'Each turn, whenever you have a couple of minutes, you place armies and give orders in secret.',
      preset === null || preset.contest === 'pact'
        ? 'You also secretly back one rival. Back each other and you both fight harder.'
        : 'You also write a short secret list and guess what is on the others’ lists. Good guesses help your armies.',
      'When the turn ends, everyone’s orders play out at once and a report says what happened.',
    ],
  };
}
