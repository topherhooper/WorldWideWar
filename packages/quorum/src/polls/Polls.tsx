import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { InviteSummaryView, PollSummaryView } from '@www/server/api-types';

import { api, ApiError } from '../api.js';
import { DayLeaf, Dots, daysAway, timeOf } from '../bits.js';

/** One thing on the front page, whether it began as an invite or as a poll. */
interface Item {
  key: string;
  to: string;
  /** The day it happens, or null while a poll is still finding one. */
  when: string | null;
  title: string;
  line: ReactNode;
  badge?: string;
}

const SAID = { yes: "you're in", maybe: "you're a maybe", no: "you can't" } as const;

/**
 * The front page. It is sorted by what it asks of you, not by what kind of thing it is:
 * what is waiting on your answer, what is coming up, what is still being decided, and what is
 * over.
 */
export function Polls() {
  const [polls, setPolls] = useState<PollSummaryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteSummaryView[]>([]);

  useEffect(() => {
    api
      .listPolls()
      .then(setPolls)
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'failed to load polls'),
      );
    // The page is still useful without this list, so its failure stays quiet.
    api
      .listInvites()
      .then(setInvites)
      .catch(() => undefined);
  }, []);

  // Over means it started more than six hours ago, or was called off.
  const now = Date.now();
  const over = (iso: string) => Date.parse(iso) < now - 6 * 3_600_000;

  const needs: Item[] = [];
  const coming: Item[] = [];
  const deciding: Item[] = [];
  const past: Item[] = [];

  for (const i of invites) {
    const gone = i.status === 'cancelled' || over(i.startsAt);
    const item: Item = {
      key: `i-${i.id}`,
      to: `/i/${i.id}`,
      when: i.startsAt,
      title: i.title,
      line: gone ? (
        i.status === 'cancelled' ? (
          'Cancelled'
        ) : (
          daysAway(i.startsAt, now)
        )
      ) : (
        <>
          {daysAway(i.startsAt, now)} · {timeOf(i.startsAt)}
          <br />
          <Dots on={i.yesCount} of={i.yesCount} /> {i.yesCount} coming
          {i.isHost ? ' · yours' : i.myAnswer !== null ? ` · ${SAID[i.myAnswer]}` : ''}
        </>
      ),
    };
    if (gone) past.push(item);
    else if (i.myAnswer === null && !i.isHost) needs.push({ ...item, badge: 'Answer' });
    else coming.push(item);
  }

  for (const p of polls ?? []) {
    const answered = (
      <>
        <Dots on={p.answeredCount} of={p.memberCount} /> {p.answeredCount} of {p.memberCount}{' '}
        answered
      </>
    );
    const item: Item = {
      key: `p-${p.id}`,
      to: `/p/${p.id}`,
      when: null,
      title: p.title,
      line: answered,
    };
    if (p.status === 'cancelled') past.push({ ...item, line: 'Cancelled' });
    else if (p.status === 'locked') {
      const when = p.lockedStartsAt;
      const settled: Item = {
        ...item,
        when,
        line: when === null ? 'Time picked' : `${daysAway(when, now)} · ${timeOf(when)}`,
      };
      if (when !== null && over(when)) past.push(settled);
      else coming.push(settled);
    } else if (!p.iAnswered) needs.push({ ...item, badge: 'Your turn' });
    else if (p.isOrganizer && p.memberCount > 1 && p.answeredCount === p.memberCount) {
      needs.push({ ...item, badge: 'Pick a time' });
    } else deciding.push(item);
  }

  const byDay = (a: Item, b: Item) => (a.when ?? '').localeCompare(b.when ?? '');
  coming.sort(byDay);
  past.sort(byDay).reverse();

  const card = (it: Item) => (
    <li key={it.key}>
      <Link to={it.to} className="ticket">
        <DayLeaf iso={it.when} />
        <span className="ticket-body">
          <strong>{it.title}</strong>
          <span className="muted">{it.line}</span>
        </span>
        {it.badge !== undefined && <span className="badge-due">{it.badge}</span>}
      </Link>
    </li>
  );
  const group = (title: string, items: Item[], cls = '') =>
    items.length > 0 && (
      <section className={`home-group ${cls}`}>
        <h2>{title}</h2>
        <ul className="tickets">{items.map(card)}</ul>
      </section>
    );

  const empty = polls !== null && needs.length + coming.length + deciding.length === 0;

  return (
    <main className="home">
      <div className="home-acts">
        <Link to="/invite" className="act">
          <DayLeaf iso={new Date(now).toISOString()} />
          <span>
            <strong>Have people over</strong>
            <span>You know when. Make an invite.</span>
          </span>
        </Link>
        <Link to="/new" className="act">
          <DayLeaf iso={null} />
          <span>
            <strong>Find a time</strong>
            <span>Ask when everyone can.</span>
          </span>
        </Link>
      </div>

      {error !== null && <p className="error">{error}</p>}
      {polls === null && error === null && <p className="home-note">Loading…</p>}
      {empty && <p className="home-note">Nothing on. Start something and send the link.</p>}

      {group('Waiting on you', needs, 'is-needs')}
      {group('Coming up', coming)}
      {group('Still deciding', deciding)}
      {past.length > 0 && (
        <details className="finished-games">
          <summary>Past ({past.length})</summary>
          <ul className="tickets">{past.map(card)}</ul>
        </details>
      )}
    </main>
  );
}
