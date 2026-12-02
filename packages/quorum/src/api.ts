import type {
  AnswerPollRequest,
  CreateInviteRequest,
  CreatePollRequest,
  GameInviteView,
  InviteHostView,
  InviteSummaryView,
  LockPollRequest,
  PastMemberView,
  PollSummaryView,
  PollView,
} from '@www/server/api-types';

import { apiFetch } from '@www/site/api';

export { ApiError } from '@www/site/api';

export const api = {
  createPoll: (req: CreatePollRequest) => apiFetch<{ id: string }>('POST', '/api/polls', req),
  listPolls: () => apiFetch<PollSummaryView[]>('GET', '/api/polls'),
  pastMembers: () => apiFetch<PastMemberView[]>('GET', '/api/polls/past-members'),
  joinPoll: (id: string) => apiFetch<PollView>('POST', `/api/polls/${id}/join`),
  getPoll: (id: string) => apiFetch<PollView>('GET', `/api/polls/${id}`),
  answerPoll: (id: string, req: AnswerPollRequest) =>
    apiFetch<PollView>('PUT', `/api/polls/${id}/answer`, req),
  lockPoll: (id: string, req: LockPollRequest) =>
    apiFetch<PollView>('POST', `/api/polls/${id}/lock`, req),
  cancelPoll: (id: string) => apiFetch<{ ok: true }>('DELETE', `/api/polls/${id}`),
  createInvite: (req: CreateInviteRequest) => apiFetch<{ id: string }>('POST', '/api/invites', req),
  listInvites: () => apiFetch<InviteSummaryView[]>('GET', '/api/invites'),
  /** Host only: the guests with the contact details they left. */
  hostInvite: (id: string) => apiFetch<InviteHostView>('GET', `/api/invites/${id}`),
  cancelInvite: (id: string) => apiFetch<{ ok: true }>('DELETE', `/api/invites/${id}`),
  /** A game on Play, described for a guest, with whatever has already been sent for it. */
  gameInvite: (id: string) => apiFetch<GameInviteView>('GET', `/api/games/${id}/invite`),
};
