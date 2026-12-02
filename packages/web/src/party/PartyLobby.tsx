import { useEffect, useRef, useState } from 'react';
import {
  MAX_CANDLES,
  MAX_ROUND_MINUTES,
  MIN_CANDLES,
  MIN_ROUND_MINUTES,
  MIN_TRAITOR_GROWNUPS,
} from '@www/engine/party';
import type { PartyGameView } from '@www/server/api-types';

import { DeleteGame } from '../game/DeleteGame.js';
import { LobbyInvite } from '../LobbyInvite.js';
import { useMood } from '@www/site/scenes';

/**
 * Filling the hall. The invite link is the page's own URL, exactly as for every
 * other mode — which is the whole reason the party stopped being a four-letter
 * code read aloud at a table.
 */
export function PartyLobby({
  view,
  busy,
  error,
  onSeat,
  onDrop,
  onConfig,
  onDeal,
}: {
  view: PartyGameView;
  busy: boolean;
  error: string | null;
  onSeat: (dependents: { name: string; young: boolean }[]) => void;
  onDrop: (slot: number) => void;
  onConfig: (patch: { candles?: number; roundMinutes?: number }) => void;
  onDeal: () => void;
}) {
  const mine = view.mySlot === null ? null : view.seats.find((s) => s.slot === view.mySlot);
  const [names, setNames] = useState(() => (mine?.dependents ?? []).map((d) => d.name).join(', '));
  const [young, setYoung] = useState(true);
  // The server's list changes under the field when the host seats an invited guest from the
  // invitation card, and a stale field would drop them again on the next update.
  const brought = (mine?.dependents ?? []).map((d) => d.name).join(', ');
  useEffect(() => setNames(brought), [brought]);
  const [copied, setCopied] = useState(false);

  const parse = (): { name: string; young: boolean }[] =>
    names
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n !== '')
      .map((name) => ({ name, young }));

  const grownUps = view.party.roster.filter((r) => !r.young && !r.absent).length;
  const shortHanded = view.party.mode === 'traitor' && grownUps < MIN_TRAITOR_GROWNUPS;

  const copyLink = () => {
    void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true));
  };

  // Both parties happen after dark.
  useMood('night');
  const kids = view.party.roster.filter((r) => r.young && !r.absent).length;
  // One seat holds four people besides its owner (the server's limit).
  const phoneFull = (mine?.dependents.length ?? 0) >= 4;
  const initials = (name: string) =>
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('');

  return (
    <main className="panel party-lobby">
      <h2>{view.party.mode === 'together' ? 'Bedtime Mystery' : 'Dinner Party Mystery'}</h2>
      <p className="muted">
        {view.party.mode === 'together'
          ? 'Nobody here will have laid the curse — you work it out side by side, against the candles.'
          : 'One of the grown-ups here will have laid the curse, and the hall votes on who.'}
      </p>

      {/* The invitation is the thing to send: it has the day, the place and the game, and it
          brings each guest here once they have said yes. */}
      <LobbyInvite
        gameId={view.id}
        isHost={view.isHost}
        seated={view.seats.flatMap((s) => [s.name, ...s.dependents.map((d) => d.name)])}
        seatHereFull={phoneFull}
        {...(mine != null
          ? {
              onSeatHere: (name: string) =>
                onSeat([...mine.dependents.map((d) => ({ ...d })), { name, young: false }]),
            }
          : {})}
      />

      <h3 className="table-title">
        At the table
        <span>
          {grownUps} {grownUps === 1 ? 'grown-up' : 'grown-ups'}
          {kids > 0 && `, ${kids} little`}
        </span>
      </h3>
      <ul className="table-seats">
        {view.seats.map((seat) => (
          <li key={seat.slot} className={seat.slot === view.mySlot ? 'is-me' : ''}>
            <span className="table-face" aria-hidden="true">
              {initials(seat.name)}
            </span>
            <div className="table-who">
              <strong>{seat.name}</strong>
              <span className="table-tags">
                {seat.isHost && <i>host</i>}
                {seat.slot === view.mySlot && <i>you</i>}
              </span>
              {seat.dependents.length > 0 && (
                <ul className="table-with" aria-label={`With ${seat.name}`}>
                  {seat.dependents.map((d) => (
                    <li key={d.name} className={d.young ? 'is-little' : ''}>
                      {d.name}
                      {d.young && <small> little</small>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {view.isHost && !seat.isHost && (
              <button className="link" disabled={busy} onClick={() => onDrop(seat.slot)}>
                not coming
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="form-row">
        <button onClick={copyLink}>{copied ? 'Link copied' : 'Copy the lobby link'}</button>
        <span className="muted">Straight to this page. Anyone who opens it can take a seat.</span>
      </div>

      <div className="party-seat-form">
        <h3>{view.mySlot === null ? 'Take your seat' : 'Anyone sharing your phone?'}</h3>
        <p className="muted">
          A child, or a grown-up whose sign-in will not work. Their card appears on your phone
          beside yours. Up to four.
        </p>
        <label>
          Their names{' '}
          <input
            value={names}
            placeholder="Robin, Wren"
            disabled={busy}
            onChange={(e) => setNames(e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={young}
            disabled={busy}
            onChange={(e) => setYoung(e.target.checked)}
          />{' '}
          they&rsquo;re little
        </label>
        <button disabled={busy} onClick={() => onSeat(parse())}>
          {view.mySlot === null ? 'Take a seat' : 'Update who is sharing my phone'}
        </button>
      </div>

      {view.isHost && (
        <div className="party-dials">
          <h3>How long have we got?</h3>
          <p className="party-length">
            <strong>{view.party.candles * view.party.roundMinutes}</strong> minutes of mingling,
            plus the arguing
          </p>
          <div className="form-row">
            <Dial
              label="Candles"
              value={view.party.candles}
              min={MIN_CANDLES}
              max={MAX_CANDLES}
              busy={busy}
              onCommit={(candles) => onConfig({ candles })}
            />
            <Dial
              label="Minutes a round"
              value={view.party.roundMinutes}
              min={MIN_ROUND_MINUTES}
              max={MAX_ROUND_MINUTES}
              busy={busy}
              onCommit={(roundMinutes) => onConfig({ roundMinutes })}
            />
          </div>
          <p className="muted">One candle burns down each round.</p>
        </div>
      )}

      {error !== null && <p className="error">{error}</p>}

      {view.isHost && (
        <div className="party-deal">
          <button className="party-deal-go" disabled={busy || shortHanded} onClick={onDeal}>
            Deal the roles
          </button>
          <span className="muted">
            {shortHanded
              ? `A hunt needs ${MIN_TRAITOR_GROWNUPS} grown-ups — with two, the innocent one can never carry a vote. Start a bedtime party instead.`
              : 'When everyone who is coming has a seat. After this nobody can join.'}
          </span>
        </div>
      )}
      {!view.isHost && <p className="muted">Waiting for the host to deal the roles.</p>}

      {/* A party the host opened by mistake, or one the evening moved past, was
          undeletable: the war lobby has had this button since the beginning and
          the party lobby never grew one, so a mis-clicked card sat in everyone's
          list forever. The endpoint was always kind-agnostic — only the control
          was missing. */}
      {view.isHost && (
        <div className="host-tools">
          <DeleteGame gameId={view.id} label="Delete this party" />
        </div>
      )}
    </main>
  );
}

/**
 * One host dial: a number the server owns, edited through a local draft.
 *
 * These two were controlled straight off `view.party`, with the change handler
 * firing a config request per keystroke. Emptying the box to type a new number
 * sent `Number('') === 0`, the server rejected it as out of range, and the old
 * value snapped back — so the field could neither be cleared nor replaced, only
 * nudged by the spinner. Same shape as the move-count fix in OrdersPanel and
 * the turn-length one in GameSetup: hold the raw string while it is being
 * typed, commit once on blur or Enter.
 *
 * `value` is the dependency rather than the view, so a lobby poll that returns
 * the same number does not wipe what the host is halfway through typing.
 */
function Dial({
  label,
  value,
  min,
  max,
  busy,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  busy: boolean;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  // What the last commit sent, so pressing Enter and then leaving the field
  // does not send it twice: `value` only catches up a round-trip later. Cleared
  // on the next keystroke, so re-sending the same number after a failure works.
  const sent = useRef<number | null>(null);

  // Clamp rather than reject: the host who types 90 minutes a round means the
  // longest round there is, and a 400 in red is a worse answer than 60.
  const commit = () => {
    const typed = Math.round(Number(draft));
    if (draft.trim() === '' || !Number.isFinite(typed)) {
      setDraft(String(value));
      return;
    }
    const next = Math.min(max, Math.max(min, typed));
    setDraft(String(next));
    if (next === value || next === sent.current) return;
    sent.current = next;
    onCommit(next);
  };

  return (
    <label>
      {label}{' '}
      <input
        type="number"
        min={min}
        max={max}
        value={draft}
        disabled={busy}
        onChange={(e) => {
          sent.current = null;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}
