import type { ReactNode } from 'react';
import type { GameView } from '@www/server/api-types';
import { presetById } from '@www/engine';

import { secretStep } from '../pages/modes.js';

const turnLength = (minutes: number): string =>
  minutes % 1440 === 0 && minutes >= 1440
    ? minutes === 1440
      ? 'a day'
      : `${minutes / 1440} days`
    : minutes % 60 === 0 && minutes >= 60
      ? minutes === 60
        ? 'an hour'
        : `${minutes / 60} hours`
      : `${minutes} minutes`;

const INK = '#2a1c3d';

/** The small drawings at the head of each card. One box, a few strokes, the site's colours. */
const DRAWN: Record<string, ReactNode> = {
  turn: (
    <>
      <circle cx="20" cy="20" r="14" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <path d="M20 10v10l7 5" fill="none" stroke="#e8662c" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  armies: (
    <>
      <circle cx="13" cy="26" r="7" fill="#6cc3cf" stroke={INK} strokeWidth="2" />
      <circle cx="27" cy="26" r="7" fill="#6cc3cf" stroke={INK} strokeWidth="2" />
      <circle cx="20" cy="14" r="7" fill="#e3b93a" stroke={INK} strokeWidth="2" />
    </>
  ),
  fight: (
    <>
      <path d="M8 32 30 8M32 32 10 8" stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
      <path d="M26 6l6-1-1 6M14 6 8 5l1 6" fill="none" stroke="#c2437a" strokeWidth="2.5" />
    </>
  ),
  secret: (
    <>
      <rect x="6" y="11" width="28" height="20" rx="3" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <path d="M7 13l13 10 13-10" fill="none" stroke={INK} strokeWidth="2.5" />
      <circle cx="20" cy="25" r="4" fill="#c2437a" />
    </>
  ),
  map: (
    <>
      <path d="M4 30 13 14l6 9 5-13 12 20z" fill="#9cc77e" stroke={INK} strokeWidth="2" />
      <path
        d="M4 35c5-4 9 3 14-1s9 3 18-2"
        fill="none"
        stroke="#3f7fbf"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </>
  ),
  disaster: (
    <>
      <circle cx="20" cy="20" r="5" fill="#7a2a1c" />
      <circle cx="20" cy="20" r="10" fill="none" stroke="#7a2a1c" strokeWidth="2.5" opacity="0.7" />
      <circle cx="20" cy="20" r="15" fill="none" stroke="#7a2a1c" strokeWidth="2" opacity="0.4" />
    </>
  ),
  win: (
    <>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const angle = Math.PI * (1 - i / 6);
        return (
          <circle
            key={i}
            cx={20 + Math.cos(angle) * 14}
            cy={30 - Math.sin(angle) * 14}
            r="3.4"
            fill={i < 4 ? '#e8662c' : '#cfc9bb'}
            stroke={INK}
            strokeWidth="1.2"
          />
        );
      })}
      <path d="M20 31v-9" stroke="#d99a1c" strokeWidth="2.5" strokeDasharray="3 2" />
    </>
  ),
  paper: (
    <>
      <rect x="7" y="6" width="26" height="28" rx="2" fill="#fff" stroke={INK} strokeWidth="2.5" />
      <path d="M11 13h18" stroke={INK} strokeWidth="4" />
      <path d="M11 20h18M11 25h18M11 30h11" stroke={INK} strokeWidth="1.8" opacity="0.6" />
    </>
  ),
};

function Card({ drawn, title, children }: { drawn: string; title: string; children: ReactNode }) {
  return (
    <article className="how-card">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        {DRAWN[drawn]}
      </svg>
      <h4>{title}</h4>
      {children}
    </article>
  );
}

/**
 * How the game works, for people waiting in the lobby: the whole of it, in cards, with this
 * game's own numbers. It is the reading for the wait; the panels on the board repeat the
 * parts that matter mid-turn.
 */
export function HowToPlay({ view }: { view: GameView }) {
  const { rules } = view;
  const preset = presetById(view.presetId ?? view.contest);
  const coop = rules.coop === true;
  const real = view.mapId !== null;
  const disaster = view.map.catastrophe?.name ?? 'The storm';
  const theDisaster = disaster.replace(/^The /, 'the ');
  const every = rules.stormInterval === 1 ? 'every turn' : `every ${rules.stormInterval} turns`;
  const percent = (share: number) => `${Math.round(share * 100)}%`;

  return (
    <div className="how-cards">
      <Card drawn="turn" title="A turn">
        <p>
          A turn lasts {turnLength(view.turnMinutes)}, and the game is {view.turnCap} turns at most.
          Any time in a turn you open the map, place your new armies and give your orders. It takes
          a couple of minutes.
        </p>
        <p>
          Orders are secret. When the time is up they all play out at once, so you are guessing what
          the others will do, not answering it. If everyone locks in early the turn ends early. Miss
          a turn and your armies just hold.
        </p>
      </Card>

      <Card drawn="armies" title="Armies">
        <p>
          Every turn you are given new armies to place on land you hold: a few for showing up, more
          for the land you hold that connects back to your capital (★), and a bonus for holding
          every place in a region.
        </p>
        <p>
          {real && 'A city is worth one more army a turn. '}
          {rules.plunderIncome > 0 &&
            `Each place you take pays ${rules.plunderIncome === 1 ? 'an army' : `${rules.plunderIncome} armies`} next turn, up to three, so moving pays and sitting still does not.`}
        </p>
      </Card>

      <Card drawn="fight" title="Orders and fights">
        <p>
          An army can move to a place next door, attack one, or support a neighbour. Supporters add
          half their strength to the fight and take no losses.
        </p>
        <p>
          The bigger side wins, and the defender wins a tie. A capital with someone in it defends at
          +2. Each side also rolls a die worth a few percent: luck can steal a close fight, never a
          lopsided one. Winning costs you half of what the loser brought, and a beaten attacker
          limps home with a third.
        </p>
      </Card>

      {preset !== null && (
        <Card drawn="secret" title={view.contest === 'pact' ? 'Alliances' : 'Secret lists'}>
          <p>{secretStep(preset)}</p>
          {view.contest === 'pact' ? (
            <p>
              This is the biggest lever in the game: your armies fight at anything from ×0.80 to
              ×1.40 depending on who backed whom. Nobody sees the pledges until the turn plays out.
              Talk in the group chat; promise things; decide what your promises are worth.
            </p>
          ) : (
            <p>
              Each turn has a topic. You rank a short list in secret, then guess how the others
              ranked theirs. The better you know the people at the table, the better you do.
            </p>
          )}
        </Card>
      )}

      {real && (
        <Card drawn="map" title="The map">
          <p>
            The borders are the real ones. A blue line along a border is a river and a row of peaks
            is a mountain range: an attack across either loses a quarter of its strength, so they
            are the walls to hide behind. An anchor marks a sea lane, which makes two distant places
            neighbours.
          </p>
          <p>
            Before the game you say where you would like to start. A place with few neighbours is
            easy to hold and slow to grow from; the middle is the opposite.
          </p>
        </Card>
      )}

      <Card drawn="disaster" title={disaster}>
        <p>
          From turn {rules.stormFirstWave}, and then {every}, {theDisaster} takes another part of
          the map, spreading outward from where it began. Land that is about to go is hatched a turn
          ahead. When it goes, everything standing on it goes too.
        </p>
        <p>
          It never takes the whole map. The ground farthest from where it starts is safe for the
          whole game, which is where the last fights happen.
        </p>
      </Card>

      <Card drawn="win" title={coop ? 'Winning, together' : 'Winning'}>
        {coop ? (
          <p>
            There are no rivals. Everyone wins if anyone is still holding ground after turn{' '}
            {view.turnCap}, and the score is how many of you made it.
          </p>
        ) : (
          <>
            <p>
              {real
                ? `Every place sends seats to a house, the big places more. Hold ${percent(rules.dominationShare)} of the seats and you have a majority, and the game.`
                : `Hold ${percent(rules.dominationShare)} of the map and the game is yours.`}{' '}
              You can also win by being the last one standing, or by holding your own capital and
              most of the others.
            </p>
            <p>
              {view.contest === 'pact' &&
                view.playerCount >= 3 &&
                `Two players who keep backing each other for ${rules.condominiumStreak} turns and hold ${percent(rules.condominiumShare)} together ${real ? 'form a government and' : ''} share the win. `}
              If nobody has won after turn {view.turnCap}, whoever is ahead does.
            </p>
          </>
        )}
      </Card>

      <Card drawn="paper" title="The paper">
        <p>
          After every turn a front page tells what happened: who took what, who broke their word,
          what {theDisaster} swallowed. It opens by itself when you come back, and when the game is
          over you can watch the whole thing again from the first turn.
        </p>
      </Card>
    </div>
  );
}
