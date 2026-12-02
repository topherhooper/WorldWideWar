import { useEffect, useState } from 'react';
import type { GameInviteView, InviteHostView, InvitePublicView } from '@www/server/api-types';
import { siteUrl } from '@www/site/sites';

import { api } from './api.js';

const REFRESH_MS = 30_000;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * The lobby's link to Quorum. A game night is a get-together first: it has a day, a place
 * and people who need to say whether they are coming, and Quorum already does all of that
 * without asking a guest for an account. So the host finds a time and makes the invitation
 * there, and the lobby shows what came back: who is coming, and which of them have a seat.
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

  if (invite === null) {
    if (!isHost) return null;
    // A poll is out: the day is not settled yet, so that is what the lobby is waiting on.
    if (info.pollId !== null) {
      return (
        <section className="lobby-invite is-empty">
          <div>
            <strong>Finding a time</strong>
            <p>
              Your poll is out. Lock the time that wins and the invitation is one tap from there,
              already made for this game.
            </p>
          </div>
          <a className="lobby-invite-go" href={`${quorum}/p/${info.pollId}`}>
            Open the poll
          </a>
        </section>
      );
    }
    return (
      <section className="lobby-invite is-empty">
        <div>
          <strong>Send a real invitation</strong>
          <p>
            A day, a place and who is coming, on Quorum. Guests answer with a name and an email, no
            account, and the invitation tells them how to play.
          </p>
        </div>
        <div className="lobby-invite-ways">
          <a className="lobby-invite-go" href={`${quorum}/invite?${forGame}`}>
            Make the invitation
          </a>
          <a href={`${quorum}/new?${forGame}`}>Not sure when? Find a time first</a>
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
  const unseated = invite.coming.filter((n) => !hasSeat(n)).length;

  return (
    <section className="lobby-invite">
      <div className="lobby-invite-head">
        <div>
          <span className="lobby-invite-tag">The invitation</span>
          <strong>{invite.title}</strong>
          <p>
            {invite.days != null && 'Starts '}
            {when(invite.startsAt)}
            {invite.days != null && <> · runs {invite.days} days</>}
            {invite.online === true ? (
              <> · Online</>
            ) : (
              invite.where !== '' && <> · {invite.where}</>
            )}
          </p>
        </div>
        <div className="lobby-invite-acts">
          <button type="button" className="lobby-invite-go" onClick={() => void share()}>
            Send it
          </button>
          <a href={url}>Open it</a>
        </div>
      </div>
      {note !== null && <p className="muted">{note}</p>}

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
      </p>
      <ul className="lobby-guests">
        {invite.coming.map((name, i) => (
          <li key={`${name}-${i}`} className={hasSeat(name) ? 'is-seated' : ''}>
            <span className="lobby-guest-mark" aria-hidden="true">
              {hasSeat(name) ? '✓' : '…'}
            </span>
            <span>
              {name}
              {(invite.comingPlus?.[i] ?? 0) > 0 && <> +{invite.comingPlus?.[i]}</>}
              <small>{hasSeat(name) ? 'has a seat' : 'no seat yet'}</small>
            </span>
            {isHost && onSeatHere !== undefined && !seatHereFull && !hasSeat(name) && (
              <button type="button" className="link" onClick={() => onSeatHere(name)}>
                Seat on my phone
              </button>
            )}
          </li>
        ))}
        {invite.maybe.map((name, i) => (
          <li key={`maybe-${name}-${i}`} className="is-maybe">
            <span className="lobby-guest-mark" aria-hidden="true">
              ?
            </span>
            <span>
              {name}
              <small>maybe</small>
            </span>
          </li>
        ))}
      </ul>
      {isHost && unseated > 0 && (
        <p className="muted">
          {seatHereFull
            ? 'Your phone already holds as many people as one seat can. Anyone else needs a seat of their own, from the link in their answer.'
            : 'Everyone who is coming gets a link to this lobby with their answer. Someone with no Google account can share your phone instead.'}
        </p>
      )}
    </section>
  );
}
