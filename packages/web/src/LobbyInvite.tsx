import { useEffect, useState } from 'react';
import type { GameInviteView, InviteHostView, InvitePublicView } from '@www/server/api-types';
import { Scene, sceneFor } from '@www/site/scenes';
import { siteUrl } from '@www/site/sites';

import { api } from './api.js';

const REFRESH_MS = 30_000;
/** One colour per chair, in the garden's palette, so the table is a ring of people. */
const CHAIRS = ['#e8662c', '#e3b93a', '#6cc3cf', '#c2437a', '#9cc77e', '#b79be0', '#f2a0a0'];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * The lobby's link to Quorum. A game night is a get-together first: it has a day, a place
 * and people who need to say whether they are coming, and Quorum already does all of that
 * without asking a guest for an account. So the host finds a time and makes the invitation
 * there, and the lobby draws what came back as the table itself, seen from above: a chair
 * for everyone who is coming, filled in once they have a seat in the game, an outline until
 * then, and a ghost of a chair for a maybe.
 */
export function LobbyInvite({
  gameId,
  isHost,
  seated,
  onSeatHere,
  seatHereFull = false,
}: {
  gameId: string;
  isHost: boolean;
  /** Every name already at the table, people brought along included. */
  seated: string[];
  /** Given, the host can seat someone who answered but has no seat, on the host's phone. */
  onSeatHere?: (name: string) => void;
  /** True once the host's phone holds as many people as one seat may. */
  seatHereFull?: boolean;
}) {
  const [info, setInfo] = useState<GameInviteView | null | undefined>(undefined);
  const [invite, setInvite] = useState<InvitePublicView | null>(null);
  const [host, setHost] = useState<InviteHostView | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Who is at the table is part of what the server matches against, so a seat taken or given
  // asks again instead of waiting for the next tick.
  const table = seated.join('|');
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .gameInvite(gameId)
        .then(async (found) => {
          const [pub, mine] =
            found.inviteId === null
              ? [null, null]
              : await Promise.all([
                  api.invitePublic(found.inviteId),
                  // A 403 just means this player is a guest, not the host.
                  isHost ? api.inviteHost(found.inviteId).catch(() => null) : Promise.resolve(null),
                ]);
          if (!live) return;
          setInfo(found);
          setInvite(pub);
          setHost(mine);
        })
        // The lobby works without it; say nothing rather than alarm anyone.
        .catch(() => live && setInfo((v) => v ?? null));
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [gameId, isHost, table]);

  if (info === undefined || info === null) return null;
  const quorum = siteUrl('quorum');
  const forGame = `game=${encodeURIComponent(gameId)}`;
  const scene = sceneFor(info.game, invite?.online === true);

  if (invite === null) {
    if (!isHost) return null;
    // A poll is out: the day is not settled yet, so that is what the lobby is waiting on.
    const polling = info.pollId !== null;
    return (
      <section className={`lobby-invite is-empty tone-${scene}`}>
        <Scene name={scene} />
        <div className="lobby-invite-ask">
          <strong>{polling ? 'Finding a time' : 'Send a real invitation'}</strong>
          {polling ? (
            <a className="lobby-invite-go" href={`${quorum}/p/${info.pollId}`}>
              Open the poll
            </a>
          ) : (
            <>
              <a className="lobby-invite-go" href={`${quorum}/invite?${forGame}`}>
                Make the invitation
              </a>
              <a href={`${quorum}/new?${forGame}`}>Not sure when? Find a time first</a>
            </>
          )}
        </div>
      </section>
    );
  }

  const url = `${quorum}/i/${invite.id}`;
  const share = async () => {
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: invite.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setNote('Invitation link copied');
    } catch {
      // A dismissed share sheet rejects; nothing went wrong.
    }
  };

  // The server matches by account and email; the names at the table cover the moment
  // between seating someone and the server's next answer.
  const hasSeat = (name: string) =>
    info.seatedNames.includes(name) || seated.some((s) => same(s, name));
  const waiting = host?.guests.filter((g) => g.answer === null).length ?? 0;
  const plusOf = (i: number) => invite.comingPlus?.[i] ?? 0;
  const chairs = [
    ...invite.coming.map((name, i) => ({
      name,
      plus: plusOf(i),
      state: hasSeat(name) ? ('seated' as const) : ('open' as const),
    })),
    ...invite.maybe.map((name) => ({ name, plus: 0, state: 'maybe' as const })),
  ];
  const toSeat = invite.coming.filter((n) => !hasSeat(n));
  const SAYS = { seated: 'has a seat', open: 'no seat yet', maybe: 'maybe' };

  return (
    <section className={`lobby-invite tone-${scene}`}>
      {/* The table from above. Chairs sit on an oval round it, the first at the head. */}
      <div className={`lobby-table${chairs.length > 12 ? ' is-crowded' : ''}`}>
        <div className="lobby-table-top">
          <Scene name={scene} />
          <div>
            <strong>{invite.title}</strong>
            <span>
              {invite.days != null && 'Starts '}
              {when(invite.startsAt)}
              {invite.days != null && <> · {invite.days} days</>}
            </span>
            <span>{invite.online === true ? 'Online' : invite.where}</span>
          </div>
        </div>
        <ul>
          {chairs.map((chair, i) => {
            const turn = (i / chairs.length) * 2 * Math.PI - Math.PI / 2;
            return (
              <li
                key={`${chair.name}-${i}`}
                className={`chair is-${chair.state}`}
                style={{
                  left: `${50 + 46 * Math.cos(turn)}%`,
                  top: `${50 + 45 * Math.sin(turn)}%`,
                  ['--chair' as string]: CHAIRS[i % CHAIRS.length],
                }}
              >
                <span className="chair-face" aria-hidden="true">
                  {chair.state === 'maybe' ? '?' : initials(chair.name)}
                  {chair.plus > 0 && <i>+{chair.plus}</i>}
                </span>
                <span className="chair-name">
                  <span className="sr-only">{chair.name}</span>
                  <span aria-hidden="true">{first(chair.name)}</span>
                  <small className="sr-only">
                    {chair.plus > 0 && `plus ${chair.plus}, `}
                    {SAYS[chair.state]}
                  </small>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <p className="lobby-invite-count">
        <strong>{invite.coming.length}</strong> coming
        {invite.maybe.length > 0 && (
          <>
            {' '}
            · <strong>{invite.maybe.length}</strong> maybe
          </>
        )}
        {waiting > 0 && (
          <>
            {' '}
            · <strong>{waiting}</strong> not answered
          </>
        )}
        {toSeat.length > 0 && (
          <>
            {' '}
            · <strong>{toSeat.length}</strong> without a seat
          </>
        )}
      </p>
      <div className="lobby-invite-acts">
        <button type="button" className="lobby-invite-go" onClick={() => void share()}>
          Send it
        </button>
        <a href={url}>Open it</a>
        {note !== null && <span className="muted">{note}</span>}
      </div>

      {isHost && onSeatHere !== undefined && toSeat.length > 0 && (
        <div className="lobby-to-seat">
          {seatHereFull ? (
            <p className="muted">
              Your phone already holds as many people as one seat can. Anyone else needs a seat of
              their own.
            </p>
          ) : (
            <ul aria-label="Coming, without a seat">
              {toSeat.map((name, i) => (
                <li key={`${name}-${i}`}>
                  <span>{name}</span>
                  <button type="button" className="link" onClick={() => onSeatHere(name)}>
                    Seat on my phone
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
