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

  return (
    <main className="panel">
      <h2>{view.party.mode === 'together' ? 'Bedtime party' : 'Dinner party'}</h2>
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
        {...(mine != null
          ? {
              onSeatHere: (name: string) =>
                onSeat([...mine.dependents.map((d) => ({ ...d })), { name, young: false }]),
            }
          : {})}
      />

      <h3>At the table</h3>
      <div className="form-row">
        <button onClick={copyLink}>{copied ? 'Link copied' : 'Copy the lobby link'}</button>
        <span className="muted">Straight to this page. Anyone who opens it can take a seat.</span>
      </div>

      <ul className="seat-list">
        {view.seats.map((seat) => (
          <li key={seat.slot} className="seat">
            <span>
              {seat.name}
              {seat.isHost ? ' — host' : ''}
              {seat.slot === view.mySlot ? ' (you)' : ''}
              {seat.dependents.length > 0 && (
                <span className="muted"> with {seat.dependents.map((d) => d.name).join(', ')}</span>
              )}
            </span>
            {view.isHost && !seat.isHost && (
              <button className="link" disabled={busy} onClick={() => onDrop(seat.slot)}>
                not coming
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="party-seat-form">
        <label>
          Who came with you?{' '}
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
        <p className="muted">
          Anyone without a phone of their own goes here — a child, or a grown-up whose sign-in will
          not work. Their card appears on yours.
        </p>
        <button disabled={busy} onClick={() => onSeat(parse())}>
          {view.mySlot === null ? 'Take a seat' : 'Update who came with me'}
        </button>
      </div>

      {view.isHost && (
        <div className="party-dials">
          <h3>How long have we got?</h3>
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
          <p className="muted">
            About {view.party.candles * view.party.roundMinutes} minutes of mingling, plus the
            arguing.
          </p>
        </div>
      )}

      {error !== null && <p className="error">{error}</p>}

      {view.isHost && (
        <div className="form-row">
          <button disabled={busy || shortHanded} onClick={onDeal}>
            Deal the roles
          </button>
          {shortHanded && (
            <span className="muted">
              A hunt needs {MIN_TRAITOR_GROWNUPS} grown-ups — with two, the innocent one can never
              carry a vote. Start a bedtime party instead.
            </span>
          )}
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
