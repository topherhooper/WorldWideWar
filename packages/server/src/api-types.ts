/** DTOs shared between the server routes and the web client. */

import type {
  ContestKind,
  GameState,
  GeneratedMap,
  OrderSet,
  RuleConfig,
  TurnReport,
  GameResult,
} from '@www/engine';
import type { PartyAction, PartyMode, PartyView } from '@www/engine/party';
import type { SacreAction, SacreView } from '@www/engine/sacre';

export type { SacreAction, SacreView };

import type { Dependent } from './store.js';

export type { Dependent };

export type GameStatus = 'lobby' | 'active' | 'finished';

/**
 * Which game this is. Absent means war, because every document written before
 * the party existed lacks it — and because a stale web bundle sends no kind.
 *
 * The party deliberately does *not* add a fourth `GameStatus`. A dealt-but-not-
 * begun party is `status: 'active'` with `phase: 'invited'` and no deadline: a
 * status is a wire value that a cached bundle would render as "Turn 0", and two
 * enums that can disagree about the same game are worse than one.
 */
export type GameKind = 'war' | 'party' | 'cards';

/** Which emails a player wants. Every kind defaults to on. */
export type NotifyKind = 'turnResolved' | 'gameOver' | 'reminder';

export type NotifyPrefs = Record<NotifyKind, boolean>;

export type UpdatePrefsRequest = Partial<NotifyPrefs>;

export interface SeatView {
  slot: number;
  name: string;
  isBot: boolean;
  taken: boolean;
}

export interface GameSummaryView {
  id: string;
  kind: GameKind;
  status: GameStatus;
  playerCount: number;
  seatsFilled: number;
  turn: number;
  deadlineAt: string | null;
  mySlot: number | null;
  myLocked: boolean;
  /** Which variant of the war this is; null for a party, a card game, or a pre-preset game. */
  presetId?: string | null;
  /** When it was made, so rows that are otherwise identical can be told apart. */
  createdAt?: string;
}

export interface WarGameView {
  kind: 'war';
  id: string;
  status: GameStatus;
  playerCount: number;
  seats: SeatView[];
  turn: number;
  deadlineAt: string | null;
  turnMinutes: number;
  contest: ContestKind;
  turnCap: number;
  /**
   * The rules this game actually resolves with — frozen into the doc at
   * creation. Clients must display these, never recompute via rulesFor(),
   * which drifts as balance tuning changes.
   */
  rules: RuleConfig;
  /** Null on games created before presets existed. */
  presetId: string | null;
  presetName: string;
  /** Topic for the list being written now (lobby list in lobby); null in pact games. */
  tiersTopic: string | null;
  /** Seats that have submitted their lobby list; [] outside a tiers lobby. */
  lobbyListSlots: number[];
  map: GeneratedMap;
  /** Which real map the game is on. Null for a game made on a made-up world. */
  mapId: string | null;
  /**
   * In the lobby of a real map: each seat's first choice of where to start, by slot, null for
   * a seat that has not chosen. Once the game starts this is empty.
   */
  picks: (number | null)[];
  /** The viewer's own list of places, best first; up to three. Empty if they have none. */
  myChoices: number[];
  /**
   * The order seats are served in when two want the same place, by slot. Settled when the
   * map is made. Empty outside the lobby of a real map.
   */
  draftOrder: number[];
  /**
   * What each seat has voted for, by slot; an empty object for a seat with no votes. The host
   * decides, and the votes are only what the table would like. Empty outside the lobby of a
   * real map.
   */
  votes: LobbyVote[];
  /** Redacted for the viewer; null while in lobby. */
  state: GameState | null;
  mySlot: number | null;
  myOrders: OrderSet | null;
  myLocked: boolean;
  lockedSlots: number[];
  latestReport: TurnReport | null;
  result: GameResult | null;
}

export interface PartySeatView {
  slot: number;
  name: string;
  taken: boolean;
  isHost: boolean;
  /** Guests on this seat with no account of their own. */
  dependents: Dependent[];
}

export interface PartyGameView {
  kind: 'party';
  id: string;
  status: GameStatus;
  tale: 'sleeping-beauty';
  seats: PartySeatView[];
  maxSeats: number;
  mySlot: number | null;
  isHost: boolean;
  /**
   * ISO, mirroring the party state's `phaseEndsAt`. A remaining-milliseconds
   * field would change on every poll and defeat the client's change detection,
   * so the client counts down itself.
   */
  phaseEndsAt: string | null;
  /** Redacted for the viewer. Never null — a lobby has a view too. */
  party: PartyView;
  /** Why the last action was turned away, if it was. */
  note: string | null;
}

export interface SacreSeatView {
  slot: number;
  name: string;
  taken: boolean;
  isHost: boolean;
}

export interface SacreGameView {
  kind: 'cards';
  id: string;
  status: GameStatus;
  seats: SacreSeatView[];
  maxSeats: number;
  mySlot: number | null;
  isHost: boolean;
  /** ISO, mirroring the state's `phaseEndsAt`; the client counts down itself. */
  phaseEndsAt: string | null;
  /** Redacted for the viewer. Never null -- a lobby has a view too. */
  game: SacreView;
  /** Why the last action was turned away, if it was. */
  note: string | null;
}

/** Discriminated on `kind`, so no game can ever be read as another. */
export type AnyGameView = WarGameView | PartyGameView | SacreGameView;

export interface SacreActionRequest {
  action: SacreAction;
}

export interface UpdateSacreConfigRequest {
  turnSeconds?: number;
}

export interface TakePartySeatRequest {
  /** Everyone arriving on this seat without a Google account of their own. */
  dependents?: Dependent[];
}

export interface PartyActionRequest {
  action: PartyAction;
}

export interface UpdatePartyConfigRequest {
  roundMinutes?: number;
  voteSeconds?: number;
  candles?: number;
}

export interface CreateGameRequest {
  /** Absent means war, which is what a web bundle cached across a deploy sends. */
  kind?: GameKind;
  /** Party only. Absent means the hunt; `together` is the family-sized tale. */
  mode?: PartyMode;
  /** One of the engine's PRESETS ids; the preset is immutable after creation. */
  presetId?: string;
  /**
   * Pre-preset clients sent a contest instead. Optional only so a web bundle
   * cached across a deploy can still create a game — new clients send presetId.
   */
  contest?: ContestKind;
  /** Cards only. How many seats the table has; 2-7, defaulting to 4. */
  players?: number;
}

export interface UpdateConfigRequest {
  playerCount?: number;
  /**
   * Change which game this is: a preset id. The turn length and game length go to the new
   * mode's own unless they are given in the same request. Everything else in the lobby (the
   * seats, the map, the picks) stays.
   */
  presetId?: string;
  /** Change the real map. The table is resized to fit it if it has to be. */
  mapId?: string;
  /**
   * Start from a moment in history (the engine's scenarios for the map), or null for a free
   * draft. Changing the map goes back to a free draft unless one is named for the new map.
   */
  scenario?: string | null;
  /** Choose the map's catastrophe. Changing the map draws a new one by chance. */
  catastrophe?: string;
  turnMinutes?: number;
  turnCap?: number;
}

/**
 * A finished game, turn by turn, for the replay. `owner` and `collapsed` are the map as it
 * stood after that turn, by territory; they are null for turns played before the server kept
 * them, where the client works the map out from the report instead.
 */
export interface GameHistoryView {
  frames: {
    turn: number;
    report: TurnReport;
    owner: (number | null)[] | null;
    collapsed: boolean[] | null;
  }[];
}

/**
 * A seated player saying where they would like to start: up to three places, best first.
 * An empty list takes it all back. `territory` is the one-place form older pages send.
 */
/**
 * What one seat would like the host to choose, in the lobby of a real map. `start` is a
 * scenario id, or 'free' for a free draft. The catastrophe and the start are for the map the
 * game is on now, and are forgotten when the host changes it.
 */
export interface LobbyVote {
  /** A preset id: which game this is (Alliances, Mind Readers, …). */
  mode?: string;
  map?: string;
  catastrophe?: string;
  start?: string;
}

/** Cast, change or (with null) take back a vote. A field left out is left as it was. */
export interface LobbyVoteRequest {
  mode?: string | null;
  map?: string | null;
  catastrophe?: string | null;
  start?: string | null;
}

export interface PickStartRequest {
  territories?: number[];
  territory?: number | null;
}

export interface SubmitLobbyListRequest {
  list: string[];
}

export interface SubmitOrdersRequest {
  orders: OrderSet;
  locked: boolean;
}

export interface SubmitOrdersResponse {
  warnings: string[];
  resolved: boolean;
  view: GameView;
}

/**
 * The war view under its old name, so the many web components that predate the
 * party keep compiling unchanged. New code should say which it means.
 */
export type GameView = WarGameView;

export type PollStatus = 'open' | 'locked' | 'cancelled';
export type PollAnswer = 'yes' | 'no';

export interface CandidateView {
  id: string;
  startsAt: string; // ISO
  endsAt: string; // ISO
}

export interface PollMemberView {
  uid: string;
  name: string;
  /** null = has not confirmed yet: a holdout. */
  answeredAt: string | null;
  answers: Record<string, PollAnswer>; // candidateId → answer; empty until confirmed
}

export interface PollView {
  id: string;
  title: string;
  organizerUid: string;
  organizerName: string;
  status: PollStatus;
  candidates: CandidateView[];
  deadlineAt: string | null;
  lockedCandidateId: string | null;
  members: PollMemberView[]; // organizer first, then by joinedAt
  me: string; // caller's uid
  /** The game this poll is finding a time for, when it was started from a lobby. */
  game?: InviteGameView | null;
}

export interface PollPreview {
  title: string;
  organizerName: string;
  memberCount: number;
  status: PollStatus;
}

export interface PollSummaryView {
  id: string;
  title: string;
  status: PollStatus;
  answeredCount: number;
  memberCount: number;
  iAnswered: boolean;
  isOrganizer: boolean;
  lockedStartsAt: string | null;
  createdAt: string;
}

export interface CreatePollRequest {
  title: string;
  candidates: { startsAt: string; endsAt: string }[]; // ISO instants
  deadlineAt?: string | null; // ISO instant
  addUids?: string[]; // from past polls (Q12)
  /** A game the caller hosts on Play: the poll, and the invite made from it, are for it. */
  forGameId?: string;
}
export interface AnswerPollRequest {
  answers: Record<string, PollAnswer>;
}
export interface LockPollRequest {
  candidateId: string;
}
export interface PastMemberView {
  uid: string;
  name: string;
}

// ── Invites: a public page for a get-together, answered with a name and an email ──

export type InviteAnswer = 'yes' | 'maybe' | 'no';
export type InviteStatus = 'open' | 'cancelled';

/**
 * The game an invite is for, when the host made it from a game's lobby on Play. Enough for
 * the invitation to say what will be played and to link to the lobby; nothing secret.
 */
export interface InviteGameView {
  id: string;
  kind: GameKind;
  /** The party's shape; null for the other games. */
  mode: 'traitor' | 'together' | null;
  /** The war's mode; null for the other games. */
  presetId: string | null;
  /** What it is called: "Dinner Party Mystery". */
  name: string;
  /** One sentence a guest who has never heard of it can picture. */
  blurb: string;
  /** What to bring or do beforehand. */
  bring: string;
  /** How to play, from a guest's side, in order. */
  steps: string[];
  /** How this game is actually played, so an invitation for it starts out the right shape. */
  plan: GamePlan;
}

/**
 * The shape of a get-together for one game: a dinner at somebody's house, or ten days of
 * two-minute turns from wherever everyone is. The new-invite form starts from it; the host
 * can change all of it.
 */
export interface GamePlan {
  /** Played apart, each on their own phone. */
  online: boolean;
  /** Runs over this many days; null for something that happens in one sitting. */
  days: number | null;
  /** How long one sitting lasts, for a suggested end; null when it runs over days. */
  hours: number | null;
  /** A sensible time to start, "HH:MM". */
  startTime: string;
  /** How much of anyone's time it takes, in a few words. */
  takes: string;
  /** A title worth sending. */
  title: string;
  /** Lines a host might want in the note, to add with a tap. */
  noteIdeas: string[];
}

/** What a game's lobby shows about getting people there. */
export interface GameInviteView {
  /** The newest open invite for the game, if there is one. */
  inviteId: string | null;
  /** A poll still finding a time for the game, if there is one. */
  pollId: string | null;
  /** The game, described for a guest. */
  game: InviteGameView;
  /**
   * The names on the invite, exactly as the public invite lists them, of everyone who already
   * has a seat. Matched on the server by account, then email, then name, so a lobby never
   * needs a guest's contact details to know.
   */
  seatedNames: string[];
}

/** What anyone with the link sees. Names of who is coming, never contact details. */
export interface InvitePublicView {
  id: string;
  title: string;
  hostName: string;
  status: InviteStatus;
  startsAt: string; // ISO
  endsAt: string | null; // ISO
  where: string;
  note: string;
  coming: string[];
  maybe: string[];
  /** How many extra people each of `coming` is bringing, in the same order. */
  comingPlus?: number[];
  /** Happens apart, each from wherever they are; `where` is then empty. */
  online?: boolean;
  /** A call or a page to open when it is online. Empty when there is none. */
  link?: string;
  /** Runs over this many days from `startsAt`; null or absent for one sitting. */
  days?: number | null;
  /** How much of a guest's time it takes, in the host's words. Empty when not said. */
  takes?: string;
  /** Absent or null on an invite that is not for a game. */
  game?: InviteGameView | null;
  /** This browser's own answer, when it sent the token it was given for it. */
  you: { name: string; email: string; answer: InviteAnswer; plus?: number } | null;
}

/** What only the signed-in host sees: everyone, with the contact details they left. */
export interface InviteHostView {
  id: string;
  /** The poll this grew out of, if it did. */
  fromPollId: string | null;
  guests: { name: string; email: string | null; answer: InviteAnswer | null; plus?: number }[];
}

export interface InviteSummaryView {
  id: string;
  title: string;
  status: InviteStatus;
  startsAt: string;
  isHost: boolean;
  myAnswer: InviteAnswer | null;
  yesCount: number;
}

export interface CreateInviteRequest {
  /** Optional with fromPollId, where it defaults to the poll's title. */
  title?: string;
  /** Required unless fromPollId is given, which brings the poll's locked time. */
  startsAt?: string;
  endsAt?: string | null;
  /** The host's IANA zone, only used to word the time in the confirmation mail. */
  timeZone?: string;
  where?: string;
  note?: string;
  /** A poll the caller organized and locked: its time and its people carry over. */
  fromPollId?: string;
  /** A game the caller hosts on Play: the invitation says what is being played. */
  forGameId?: string;
  /** Apart, each from wherever they are. `where` is ignored. */
  online?: boolean;
  /** With `online`: an https link to a call or a page. */
  link?: string;
  /** Runs over this many days (2 to 60) from the start; `endsAt` is ignored. */
  days?: number;
  /** How much of a guest's time it takes, in a few words. */
  takes?: string;
}

/** No account: a name, an email, an answer. */
export interface RsvpInviteRequest {
  name: string;
  email: string;
  answer: InviteAnswer;
  /** The token from this browser's earlier answer, so it changes that one. */
  token?: string;
  /** How many others they are bringing, 0 to 8. */
  plus?: number;
}
export interface RsvpInviteResponse {
  /** Keep it; send it back to change the answer or to be shown it again. */
  token: string;
  invite: InvitePublicView;
}
