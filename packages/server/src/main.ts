import { buildApp } from './app.js';
import { realVerifiers } from './auth.js';
import { LogMailer, resendMailer } from './mailer.js';
import { LogPusher, fcmPusher } from './pusher.js';
import { realSessions } from './session.js';
import { initFirestore } from './store.js';
import { unsubSignerFromEnv } from './unsub.js';

// Cloud Run injects PORT; the local default dodges the Firestore emulator's 8080.
const port = Number(process.env.PORT ?? 3001);
const projectId = process.env.GCP_PROJECT ?? 'demo-www';
const baseUrl = process.env.BASE_URL ?? `http://localhost:${port}`;

// Trimmed: secrets piped in from Windows shells arrive with BOMs and newlines,
// and a single stray byte in an Authorization header kills the process at boot.
const resendKey = process.env.RESEND_API_KEY?.trim();
const mailFrom = process.env.MAIL_FROM?.trim();
const mailer =
  resendKey !== undefined && resendKey !== '' && mailFrom !== undefined
    ? resendMailer(resendKey, mailFrom)
    : new LogMailer();

// Game alerts by mail are their own switch, off unless GAME_ALERTS=on. Topher found them
// annoying (#51), but mail a person asked for, like an invite confirmation, should still send.
// They are on again since 2026-12-02, for players who turn them on: see ALERTS_DEFAULT in
// notify.ts.
const alertMailer = process.env.GAME_ALERTS?.trim() === 'on' ? mailer : new LogMailer();

// Locally and under the emulator there is no FCM, so the default is the log transport.
const pusher = process.env.PUSH_TRANSPORT === 'fcm' ? fcmPusher() : new LogPusher();

const app = buildApp({
  db: initFirestore(projectId),
  mailer,
  alertMailer,
  pusher,
  verifiers: realVerifiers({
    tickAudience: process.env.TICK_AUDIENCE ?? baseUrl,
    tickServiceAccount: process.env.TICK_SERVICE_ACCOUNT ?? '',
  }),
  baseUrl,
  quorumUrl: process.env.QUORUM_URL?.trim() || undefined,
  signer: unsubSignerFromEnv(process.env.UNSUBSCRIBE_SECRET?.trim()),
  sessions: realSessions(),
  // `topherhooper.com` in production, so one sign-in covers every subdomain. Unset elsewhere.
  sessionCookieDomain: process.env.SESSION_COOKIE_DOMAIN?.trim() || undefined,
});

app
  .listen({ port, host: '0.0.0.0' })
  .then(() => console.log(`[server] listening on :${port} (project ${projectId})`))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
