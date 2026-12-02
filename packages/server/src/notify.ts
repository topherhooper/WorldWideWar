import type { Firestore } from 'firebase-admin/firestore';

import type { NotifyKind, NotifyPrefs } from './api-types.js';
import type { Mailer } from './mailer.js';
import { usersCol, type UserDoc } from './store.js';
import type { UnsubSigner } from './unsub.js';

export type { NotifyKind, NotifyPrefs };

/**
 * What someone who has never touched the switches gets. In code that is everything, which is
 * what every test assumes. The live server runs with ALERTS_DEFAULT=off (cloudbuild.yaml):
 * Topher found the alerts annoying, so they came back on 2026-12-02 as something a player
 * turns on from the account page, not something that arrives unasked.
 */
export function defaultPrefs(setting: string | undefined): NotifyPrefs {
  const on = setting?.trim() !== 'off';
  return { turnResolved: on, gameOver: on, reminder: on };
}
export const DEFAULT_PREFS: NotifyPrefs = defaultPrefs(process.env.ALERTS_DEFAULT);

export const NOTIFY_KINDS = Object.keys(DEFAULT_PREFS) as NotifyKind[];

/** A seat, structurally — bots and empty seats arrive as nulls and are dropped. */
export interface Recipient {
  uid: string | null;
  email: string | null;
}

export interface NotifyDeps {
  db: Firestore;
  mailer: Mailer;
  signer: UnsubSigner;
  baseUrl: string;
}

export async function readPrefs(db: Firestore, uid: string): Promise<NotifyPrefs> {
  const snap = await usersCol(db).doc(uid).get();
  return { ...DEFAULT_PREFS, ...((snap.data() as UserDoc | undefined)?.notify ?? {}) };
}

/**
 * Transactional because the settings page and an unsubscribe click can land at
 * the same moment, and a read-then-write pair silently drops the earlier one.
 */
export async function writePrefs(
  db: Firestore,
  uid: string,
  patch: Partial<NotifyPrefs>,
): Promise<NotifyPrefs> {
  const ref = usersCol(db).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const merged = {
      ...DEFAULT_PREFS,
      ...((snap.data() as UserDoc | undefined)?.notify ?? {}),
      ...patch,
    };
    tx.set(ref, { notify: merged }, { merge: true });
    return merged;
  });
}

const unsubUrl = (deps: NotifyDeps, uid: string): string =>
  `${deps.baseUrl}/unsubscribe?u=${encodeURIComponent(uid)}&s=${encodeURIComponent(
    deps.signer.sign(uid),
  )}`;

/**
 * The one door alert mail leaves by. Every notification is gated on the recipient's
 * preferences here rather than at the call sites, so a new trigger cannot forget to check,
 * and every email carries a working unsubscribe link. Mail is the only channel: phone
 * notifications were removed on 2026-12-02.
 */
export async function notify(
  deps: NotifyDeps,
  kind: NotifyKind,
  recipients: Recipient[],
  mail: { subject: string; text: string; link?: string },
): Promise<void> {
  const addressable = recipients.filter(
    (r): r is { uid: string; email: string } => r.uid !== null && r.email !== null,
  );
  // getAll() rejects an empty ref list, and an all-bot game reaches here often.
  if (addressable.length === 0) return;

  const snaps = await deps.db.getAll(...addressable.map((r) => usersCol(deps.db).doc(r.uid)));

  for (const [i, recipient] of addressable.entries()) {
    const prefs = (snaps[i].data() as UserDoc | undefined)?.notify ?? {};
    if ((prefs[kind] ?? DEFAULT_PREFS[kind]) === false) continue;

    const url = unsubUrl(deps, recipient.uid);
    await deps.mailer.send({
      to: recipient.email,
      subject: mail.subject,
      text:
        `${mail.text}\n\n—\n` +
        `Choose which emails you get: ${deps.baseUrl}/settings\n` +
        `Unsubscribe from all Play email (topherhooper.com): ${url}\n`,
      headers: {
        'List-Unsubscribe': `<${url}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
  }
}
