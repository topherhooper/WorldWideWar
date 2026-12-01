import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { InviteSummaryView, PollSummaryView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { formatWhen } from '../invites/when.js';

export function Polls() {
  const [rows, setRows] = useState<PollSummaryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteSummaryView[]>([]);

  useEffect(() => {
    api
      .listPolls()
      .then(setRows)
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'failed to load polls'),
      );
    // The page is still useful without this list, so its failure stays quiet.
    api
      .listInvites()
      .then(setInvites)
      .catch(() => undefined);
  }, []);

  // What is still to come, and what is over or was called off. The server sends them soonest
  // first; the past ones read better latest first.
  const now = Date.now();
  const isPast = (i: InviteSummaryView) =>
    i.status === 'cancelled' || Date.parse(i.startsAt) < now - 6 * 3_600_000;
  const coming = invites.filter((i) => !isPast(i));
  const past = invites.filter(isPast).reverse();
  const inviteRow = (i: InviteSummaryView) => (
    <li key={i.id}>
      <Link to={`/i/${i.id}`} className="game-card">
        <span className="game-card-status">{i.title}</span>
        <span className="muted">
          {formatWhen(i.startsAt)} · {i.yesCount} coming
        </span>
        {i.status === 'cancelled' ? (
          <span className="muted">Cancelled</span>
        ) : (
          !isPast(i) && i.myAnswer === null && <span className="badge-due">Answer</span>
        )}
      </Link>
    </li>
  );

  return (
    <main>
      <section className="panel">
        <div className="form-row">
          <h2>Invites</h2>
          <Link to="/invite">
            <button>New invite</button>
          </Link>
        </div>
        {invites.length === 0 && (
          <p className="muted">Know when it is? Make an invite and send the link.</p>
        )}
        {invites.length > 0 && coming.length === 0 && <p className="muted">Nothing coming up.</p>}
        {coming.length > 0 && <ul className="game-list">{coming.map(inviteRow)}</ul>}
        {past.length > 0 && (
          <details className="finished-games">
            <summary>Past ({past.length})</summary>
            <ul className="game-list">{past.map(inviteRow)}</ul>
          </details>
        )}
      </section>
      <section className="panel">
        <div className="form-row">
          <h2>Polls</h2>
          <Link to="/new">
            <button>New poll</button>
          </Link>
        </div>
        <p>
          <Link to="/calendar">Calendar probe</Link>
        </p>
        {error !== null && <p className="error">{error}</p>}
        {rows === null && error === null && <p className="muted">Loading…</p>}
        {rows !== null && rows.length === 0 && (
          <p className="muted">No polls yet. Start one and send the link to the group chat.</p>
        )}
        {rows !== null && rows.length > 0 && (
          <ul className="game-list">
            {rows.map((p) => (
              <li key={p.id}>
                <Link to={`/p/${p.id}`} className="game-card">
                  <span className="game-card-status">{p.title}</span>
                  <span className="muted">
                    {p.answeredCount} of {p.memberCount} answered
                  </span>
                  {p.status === 'open' && !p.iAnswered && (
                    <span className="badge-due">Your turn</span>
                  )}
                  {p.status === 'locked' && p.lockedStartsAt !== null && (
                    <span className="muted">
                      Locked:{' '}
                      {new Date(p.lockedStartsAt).toLocaleString(undefined, {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                  {p.status === 'cancelled' && <span className="muted">Cancelled</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
