import type {
  AnyGameView,
  CreateGameRequest,
  Dependent,
  GameHistoryView,
  GameInviteView,
  GameSummaryView,
  GameView,
  InviteHostView,
  InvitePublicView,
  NotifyPrefs,
  PartyGameView,
  SacreGameView,
  SubmitOrdersRequest,
  SubmitOrdersResponse,
  LobbyVoteRequest,
  UpdateConfigRequest,
  UpdatePartyConfigRequest,
  UpdateSacreConfigRequest,
  UpdatePrefsRequest,
} from '@www/server/api-types';
import type { PartyAction } from '@www/engine/party';
import type { SacreAction } from '@www/engine/sacre';

import { apiFetch } from '@www/site/api';

export { ApiError } from '@www/site/api';

export const api = {
  createGame: (req: CreateGameRequest) => apiFetch<{ id: string }>('POST', '/api/games', req),
  listGames: () => apiFetch<GameSummaryView[]>('GET', '/api/games'),
  // One read for both games; the response is discriminated on `kind`.
  getGame: (id: string) => apiFetch<AnyGameView>('GET', `/api/games/${id}`),
  join: (id: string) => apiFetch<GameView>('POST', `/api/games/${id}/join`),
  start: (id: string) => apiFetch<GameView>('POST', `/api/games/${id}/start`),
  /** A finished game, turn by turn, for the replay. */
  gameHistory: (id: string) => apiFetch<GameHistoryView>('GET', `/api/games/${id}/history`),
  /** Where a seated player would like to start: up to three places, best first. */
  pickStart: (id: string, territories: number[]) =>
    apiFetch<GameView>('POST', `/api/games/${id}/pick`, { territories }),
  voteLobby: (id: string, vote: LobbyVoteRequest) =>
    apiFetch<GameView>('POST', `/api/games/${id}/vote`, vote),
  updateConfig: (id: string, req: UpdateConfigRequest) =>
    apiFetch<GameView>('POST', `/api/games/${id}/config`, req),
  resolveNow: (id: string) => apiFetch<GameView>('POST', `/api/games/${id}/resolve`),
  submitOrders: (id: string, req: SubmitOrdersRequest) =>
    apiFetch<SubmitOrdersResponse>('PUT', `/api/games/${id}/orders`, req),
  submitLobbyList: (id: string, list: string[]) =>
    apiFetch<GameView>('PUT', `/api/games/${id}/lobby-list`, { list }),
  deleteGame: (id: string) => apiFetch<{ ok: boolean }>('DELETE', `/api/games/${id}`),
  takePartySeat: (id: string, dependents: Dependent[]) =>
    apiFetch<PartyGameView>('POST', `/api/games/${id}/party/seat`, { dependents }),
  dropPartySeat: (id: string, slot: number) =>
    apiFetch<PartyGameView>('DELETE', `/api/games/${id}/party/seat/${slot}`),
  updatePartyConfig: (id: string, req: UpdatePartyConfigRequest) =>
    apiFetch<PartyGameView>('POST', `/api/games/${id}/party/config`, req),
  /** Deal, bell, meet, confirm, deny, sniff, nominate and vote all come here. */
  partyAct: (id: string, action: PartyAction) =>
    apiFetch<PartyGameView>('POST', `/api/games/${id}/party/act`, { action }),
  takeSacreSeat: (id: string) => apiFetch<SacreGameView>('POST', `/api/games/${id}/cards/seat`),
  updateSacreConfig: (id: string, req: UpdateSacreConfigRequest) =>
    apiFetch<SacreGameView>('POST', `/api/games/${id}/cards/config`, req),
  /** Deal, score, advertise, cycle, return, exchange, respond and pass. */
  sacreAct: (id: string, action: SacreAction) =>
    apiFetch<SacreGameView>('POST', `/api/games/${id}/cards/act`, { action }),
  /** The Quorum invite made for this game, for the lobby to show. */
  gameInvite: (id: string) => apiFetch<GameInviteView>('GET', `/api/games/${id}/invite`),
  invitePublic: (id: string) => apiFetch<InvitePublicView>('GET', `/api/invites/${id}/public`),
  /** Host only: the guests with the contact details they left. */
  inviteHost: (id: string) => apiFetch<InviteHostView>('GET', `/api/invites/${id}`),
  getPrefs: () => apiFetch<NotifyPrefs>('GET', '/api/prefs'),
  updatePrefs: (patch: UpdatePrefsRequest) => apiFetch<NotifyPrefs>('PUT', '/api/prefs', patch),
};
