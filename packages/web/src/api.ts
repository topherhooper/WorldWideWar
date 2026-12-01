import type {
  AnyGameView,
  CreateGameRequest,
  Dependent,
  GameSummaryView,
  GameView,
  NotifyPrefs,
  PartyGameView,
  SacreGameView,
  SubmitOrdersRequest,
  SubmitOrdersResponse,
  UpdateConfigRequest,
  UpdatePartyConfigRequest,
  UpdateSacreConfigRequest,
  UpdatePrefsRequest,
  PushTestResponse,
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
  getPrefs: () => apiFetch<NotifyPrefs>('GET', '/api/prefs'),
  updatePrefs: (patch: UpdatePrefsRequest) => apiFetch<NotifyPrefs>('PUT', '/api/prefs', patch),
  testPush: () => apiFetch<PushTestResponse>('POST', '/api/push/test'),
};
