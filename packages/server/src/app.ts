import Fastify, { type FastifyInstance } from 'fastify';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';

import type {
  CreateGameRequest,
  PartyActionRequest,
  SacreActionRequest,
  SubmitLobbyListRequest,
  SubmitOrdersRequest,
  TakePartySeatRequest,
  UpdateConfigRequest,
  UpdatePartyConfigRequest,
  UpdateSacreConfigRequest,
  UpdatePrefsRequest,
  PushTestResponse,
  CreatePollRequest,
  CreateInviteRequest,
  RsvpInviteRequest,
  AnswerPollRequest,
  LockPollRequest,
} from './api-types.js';
import type { Verifiers } from './auth.js';
import {
  createGame,
  deleteGame,
  getView,
  joinGame,
  listGames,
  readReport,
  resolveNow,
  startGame,
  submitLobbyList,
  submitOrders,
  updateConfig,
  HttpError,
  type AuthedUser,
} from './games.js';
import type { Mailer } from './mailer.js';
import { LogPusher, type Pusher } from './pusher.js';
import { NOTIFY_KINDS, pruneTokens, readPrefs, writePrefs, type NotifyDeps } from './notify.js';
import { runTick } from './tick.js';
import {
  actOnParty,
  createPartyGame,
  dropPartySeat,
  getPartyView,
  takePartySeat,
  updatePartyConfig,
} from './party.js';
import {
  actOnSacre,
  createSacreGame,
  getSacreView,
  takeSacreSeat,
  updateSacreConfig,
} from './sacre.js';
import { games, isPartyDoc, isSacreDoc, usersCol, type GameDoc, type UserDoc } from './store.js';
import {
  answerPoll,
  cancelPoll,
  createPoll,
  getPollPreview,
  getPollView,
  joinPoll,
  listPolls,
  lockPoll,
  pastMembers,
} from './polls.js';
import {
  cancelInvite,
  createInvite,
  getInviteForHost,
  getInvitePublic,
  listInvites,
  rsvpInvite,
} from './invites.js';
import { registerSessionRoutes, type Sessions } from './session.js';
import { unsubscribeErrorPage, unsubscribePage, type UnsubSigner } from './unsub.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthedUser;
  }
}

export interface AppDeps {
  db: Firestore;
  mailer: Mailer;
  /**
   * Where notify() sends: turn, game-over and reminder notices. Separate from `mailer` so
   * those can be off while mail a person asked for (an invite confirmation) still goes out.
   * Absent, alerts use `mailer`.
   */
  alertMailer?: Mailer;
  verifiers: Verifiers;
  baseUrl: string;
  signer: UnsubSigner;
  pusher?: Pusher;
  /** Where Quorum is served, for links to invites in mail. Defaults to baseUrl. */
  quorumUrl?: string | undefined;
  /** Shared sign-in across topherhooper.com sites; absent, the /api/session routes 404. */
  sessions?: Sessions;
  /** Parent domain for the shared session cookie; unset keeps it host-only. */
  sessionCookieDomain?: string | undefined;
}

/**
 * One extra read on the shared `GET /games/:id`, so the route can dispatch to
 * the right view builder. Cheap against a document Firestore has cached, and it
 * keeps `kind` out of the URL — an invite link is the same shape for both games,
 * which is the entire point of this mode living behind `/g/:id`.
 */
async function peekKind(db: FirebaseFirestore.Firestore, gameId: string): Promise<GameDoc | null> {
  const snap = await games(db).doc(gameId).get();
  return snap.exists ? (snap.data() as GameDoc) : null;
}

const isParty = (doc: GameDoc | null): boolean => doc !== null && isPartyDoc(doc);
const isSacre = (doc: GameDoc | null): boolean => doc !== null && isSacreDoc(doc);

export function buildApp(deps: AppDeps): FastifyInstance {
  const { db, verifiers } = deps;
  const notifyDeps: NotifyDeps = {
    db,
    mailer: deps.alertMailer ?? deps.mailer,
    signer: deps.signer,
    baseUrl: deps.baseUrl,
    ...(deps.pusher !== undefined ? { pusher: deps.pusher } : {}),
  };
  const app = Fastify();

  app.setErrorHandler((err, req, reply) => {
    // /unsubscribe is read by a person in a browser, not by the client app, so
    // it gets a page. Everything else is an API and gets JSON.
    if (req.url.startsWith('/unsubscribe')) {
      const status = err instanceof HttpError ? err.statusCode : 500;
      if (status >= 500) console.error('[http] unhandled error:', err);
      void reply
        .status(status)
        .type('text/html; charset=utf-8')
        .send(unsubscribeErrorPage(`${deps.baseUrl}/settings`));
      return;
    }
    if (err instanceof HttpError) {
      void reply.status(err.statusCode).send({ error: err.message });
      return;
    }
    console.error('[http] unhandled error:', err);
    void reply.status(500).send({ error: 'internal error' });
  });

  // The confirm page posts a form, and Gmail's one-click unsubscribe posts
  // `List-Unsubscribe=One-Click` — both form-encoded, which Fastify does not
  // parse out of the box. Without this they 415 before reaching the handler.
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    },
  );

  app.get('/healthz', async () => ({ ok: true }));

  // Outside the authed /api plugin: these read a cookie, not a bearer token.
  if (deps.sessions !== undefined) {
    registerSessionRoutes(app, deps.sessions, deps.sessionCookieDomain);
  }

  app.post('/internal/tick', async (req) => {
    await verifiers.verifyTick(req.headers.authorization);
    return runTick(notifyDeps, new Date());
  });

  // Public by design: reached from a link in an email, where the reader is not
  // signed in and may never have opened the app in this browser.
  const unsubQuery = (req: { query: unknown; body: unknown }): { uid: string; sig: string } => {
    const source = { ...(req.body as object | null), ...(req.query as object) } as {
      u?: string;
      s?: string;
    };
    const { u: uid, s: sig } = source;
    if (typeof uid !== 'string' || typeof sig !== 'string' || uid === '' || sig === '') {
      throw new HttpError(400, 'malformed unsubscribe link');
    }
    if (!deps.signer.verify(uid, sig)) throw new HttpError(400, 'invalid unsubscribe link');
    return { uid, sig };
  };

  // Public on purpose: a friend opening the link from a group chat is not signed in yet,
  // and Q5 wants them to see what they are signing in for. Title and organizer only —
  // never member names or answers. Registered on `app` at the full path because the
  // authenticated block below is mounted under /api.
  app.get('/api/polls/:id/preview', async (req) => {
    const { id } = req.params as { id: string };
    return getPollPreview(db, id);
  });

  // An invite is a public page: anyone with the link reads it and answers with a name and
  // an email, no account. Registered on `app` at the full path because the authenticated
  // block below is mounted under /api. Contact details never leave through these two.
  const inviteMail = { mailer: deps.mailer, quorumUrl: deps.quorumUrl ?? deps.baseUrl };
  app.get('/api/invites/:id/public', async (req) => {
    const { id } = req.params as { id: string };
    const token = req.headers['x-invite-token'];
    return getInvitePublic(db, id, typeof token === 'string' ? token : undefined);
  });
  app.post('/api/invites/:id/rsvp', async (req) => {
    const { id } = req.params as { id: string };
    return rsvpInvite(db, inviteMail, id, (req.body ?? {}) as RsvpInviteRequest);
  });

  app.get('/unsubscribe', async (req, reply) => {
    const { uid, sig } = unsubQuery(req);
    return reply.type('text/html; charset=utf-8').send(
      unsubscribePage({
        uid,
        signature: sig,
        done: false,
        settingsUrl: `${deps.baseUrl}/settings`,
      }),
    );
  });

  app.post('/unsubscribe', async (req, reply) => {
    const { uid, sig } = unsubQuery(req);
    await writePrefs(db, uid, { turnResolved: false, gameOver: false, reminder: false });
    return reply.type('text/html; charset=utf-8').send(
      unsubscribePage({
        uid,
        signature: sig,
        done: true,
        settingsUrl: `${deps.baseUrl}/settings`,
      }),
    );
  });

  app.register(
    async (api) => {
      api.addHook('preHandler', async (req) => {
        req.user = await verifiers.verifyUser(req.headers.authorization);
      });

      api.post('/games', async (req) => {
        const body = (req.body ?? {}) as CreateGameRequest;
        // Absent `kind` still means war: a web bundle cached across a deploy
        // sends none, and that must keep creating the game it always did.
        const id =
          body.kind === 'party'
            ? await createPartyGame(db, req.user, body)
            : body.kind === 'cards'
              ? await createSacreGame(db, req.user, body)
              : await createGame(db, req.user, body);
        return { id };
      });

      api.get('/games', async (req) => listGames(db, req.user));

      api.get('/prefs', async (req) => readPrefs(db, req.user.uid));

      api.put('/prefs', async (req) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const patch: UpdatePrefsRequest = {};
        for (const [key, value] of Object.entries(body)) {
          if (!NOTIFY_KINDS.includes(key as never) || typeof value !== 'boolean') {
            throw new HttpError(400, `bad preference: ${key}`);
          }
          patch[key as keyof UpdatePrefsRequest] = value;
        }
        return writePrefs(db, req.user.uid, patch);
      });

      const pushToken = (body: unknown): string => {
        const token = (body as { token?: unknown } | null)?.token;
        if (typeof token !== 'string' || token === '' || token.length > 4096) {
          throw new HttpError(400, 'bad push token');
        }
        return token;
      };
      // A fallback so the test route works when the server was built without a pusher.
      const testPusher: Pusher = deps.pusher ?? new LogPusher();

      api.post('/push/register', async (req) => {
        const token = pushToken(req.body);
        await usersCol(db)
          .doc(req.user.uid)
          .set({ pushTokens: FieldValue.arrayUnion(token) }, { merge: true });
        return { ok: true };
      });

      // POST rather than DELETE-with-body: some proxies drop DELETE bodies.
      api.post('/push/unregister', async (req) => {
        const token = pushToken(req.body);
        await usersCol(db)
          .doc(req.user.uid)
          .set({ pushTokens: FieldValue.arrayRemove(token) }, { merge: true });
        return { ok: true };
      });

      // Deliberately not through notify(): the person just asked for it, and a
      // preference must not swallow a test.
      api.post('/push/test', async (req): Promise<PushTestResponse> => {
        const snap = await usersCol(db).doc(req.user.uid).get();
        const tokens = (snap.data() as UserDoc | undefined)?.pushTokens ?? [];
        if (tokens.length === 0) throw new HttpError(409, 'no devices registered');
        // Android Chrome flagged the generic "Notifications are on" as possible spam: it
        // reads like permission bait. Name the game and the person, and say why it came.
        const first = req.user.name.split(/[\s@]/)[0] || 'there';
        const { deadTokens } = await testPusher.send(tokens, {
          title: 'play.topherhooper: your test notification',
          body: `Hi ${first}, you tapped Send a test in Settings. Turn results and order reminders will arrive like this.`,
          link: `${deps.baseUrl}/settings`,
        });
        await pruneTokens(db, req.user.uid, deadTokens);
        return { sent: tokens.length - deadTokens.length };
      });

      api.post('/polls', async (req) =>
        createPoll(db, req.user, (req.body ?? {}) as CreatePollRequest),
      );
      api.get('/polls', async (req) => listPolls(db, req.user));
      // Registered before /polls/:id so "past-members" is not read as an id.
      api.get('/polls/past-members', async (req) => pastMembers(db, req.user));
      api.post('/polls/:id/join', async (req) => {
        const { id } = req.params as { id: string };
        return joinPoll(db, id, req.user);
      });
      api.get('/polls/:id', async (req) => {
        const { id } = req.params as { id: string };
        return getPollView(db, id, req.user);
      });
      api.put('/polls/:id/answer', async (req) => {
        const { id } = req.params as { id: string };
        return answerPoll(db, id, req.user, (req.body ?? {}) as AnswerPollRequest);
      });
      api.post('/polls/:id/lock', async (req) => {
        const { id } = req.params as { id: string };
        return lockPoll(db, id, req.user, (req.body ?? {}) as LockPollRequest);
      });
      api.delete('/polls/:id', async (req) => {
        const { id } = req.params as { id: string };
        return cancelPoll(db, id, req.user);
      });

      api.post('/invites', async (req) =>
        createInvite(db, req.user, (req.body ?? {}) as CreateInviteRequest),
      );
      api.get('/invites', async (req) => listInvites(db, req.user));
      // The host's view, with the guests' contact details.
      api.get('/invites/:id', async (req) => {
        const { id } = req.params as { id: string };
        return getInviteForHost(db, id, req.user);
      });
      api.delete('/invites/:id', async (req) => {
        const { id } = req.params as { id: string };
        return cancelInvite(db, id, req.user);
      });

      // The one read both games share. It dispatches rather than branching
      // inside `getView`, because a party's view is assembled from a different
      // redactor and never touches the orders collection.
      api.get('/games/:id', async (req) => {
        const { id } = req.params as { id: string };
        const doc = await peekKind(db, id);
        if (isParty(doc)) return getPartyView(db, id, req.user);
        if (isSacre(doc)) return getSacreView(db, id, req.user);
        return getView(db, id, req.user);
      });

      api.delete('/games/:id', async (req) => {
        const { id } = req.params as { id: string };
        await deleteGame(db, id, req.user);
        return { ok: true };
      });

      api.post('/games/:id/join', async (req) => {
        const { id } = req.params as { id: string };
        return joinGame(db, id, req.user);
      });

      api.post('/games/:id/start', async (req) => {
        const { id } = req.params as { id: string };
        return startGame(db, id, req.user);
      });

      api.post('/games/:id/party/seat', async (req) => {
        const { id } = req.params as { id: string };
        return takePartySeat(db, id, req.user, (req.body ?? {}) as TakePartySeatRequest);
      });

      api.delete('/games/:id/party/seat/:slot', async (req) => {
        const { id, slot } = req.params as { id: string; slot: string };
        return dropPartySeat(db, id, req.user, Number(slot));
      });

      api.post('/games/:id/party/config', async (req) => {
        const { id } = req.params as { id: string };
        return updatePartyConfig(db, id, req.user, (req.body ?? {}) as UpdatePartyConfigRequest);
      });

      // Deal, bell, meet, confirm, deny, sniff, nominate and vote all arrive
      // here. The prototype gave each its own route and its own validation; the
      // rules live in the engine now, so the server needs one door.
      api.post('/games/:id/party/act', async (req) => {
        const { id } = req.params as { id: string };
        return actOnParty(db, id, req.user, (req.body ?? {}) as PartyActionRequest);
      });

      api.post('/games/:id/cards/seat', async (req) => {
        const { id } = req.params as { id: string };
        return takeSacreSeat(db, id, req.user);
      });

      api.post('/games/:id/cards/config', async (req) => {
        const { id } = req.params as { id: string };
        return updateSacreConfig(db, id, req.user, (req.body ?? {}) as UpdateSacreConfigRequest);
      });

      // Deal, score, advertise, cycle, return, exchange, respond and pass all
      // arrive here. The rules live in the engine, so the server needs one door.
      api.post('/games/:id/cards/act', async (req) => {
        const { id } = req.params as { id: string };
        return actOnSacre(db, id, req.user, (req.body ?? {}) as SacreActionRequest);
      });

      api.post('/games/:id/config', async (req) => {
        const { id } = req.params as { id: string };
        return updateConfig(db, id, req.user, req.body as UpdateConfigRequest);
      });

      api.post('/games/:id/resolve', async (req) => {
        const { id } = req.params as { id: string };
        return resolveNow(notifyDeps, id, req.user);
      });

      api.put('/games/:id/lobby-list', async (req) => {
        const { id } = req.params as { id: string };
        const { list } = req.body as SubmitLobbyListRequest;
        return submitLobbyList(db, id, req.user, list);
      });

      api.put('/games/:id/orders', async (req) => {
        const { id } = req.params as { id: string };
        return submitOrders(notifyDeps, id, req.user, req.body as SubmitOrdersRequest);
      });

      api.get('/games/:id/reports/:turn', async (req) => {
        const { id, turn } = req.params as { id: string; turn: string };
        const report = await readReport(db, id, Number(turn));
        if (report === null) throw new HttpError(404, 'report not found');
        return report;
      });
    },
    { prefix: '/api' },
  );

  return app;
}
