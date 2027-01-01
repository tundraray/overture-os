import {
  AgentPageViewSchema,
  AgentTasksViewSchema,
  DeepAgentRunViewSchema,
  InheritedHistorySchema,
  InterruptResponseSchema,
  RestartResponseSchema,
  SendMessageResponseSchema,
  StopResponseSchema,
  type AgentPageView,
  type AgentTasksView,
  type DeepAgentRunView,
  type HistoryQuery,
  type InheritedHistory,
  type InterruptResponse,
  type RestartResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type StopResponse,
} from '@overture-os/contracts';

import { apiRequest, historyQuery } from './api-request';

const agentRoute = (agentId: string): string =>
  `/api/agents/${encodeURIComponent(agentId)}`;

export const agentApi = {
  getAgentPage: (
    agentId: string,
    query: HistoryQuery,
  ): Promise<AgentPageView> =>
    apiRequest({
      path: `${agentRoute(agentId)}/history${historyQuery(query)}`,
      schema: AgentPageViewSchema,
    }),

  getInherited: (
    agentId: string,
    afterSeq: number,
  ): Promise<InheritedHistory> =>
    apiRequest({
      path: `${agentRoute(agentId)}/inherited${historyQuery({ afterSeq })}`,
      schema: InheritedHistorySchema,
    }),

  getRun: (agentId: string): Promise<DeepAgentRunView> =>
    apiRequest({
      path: `${agentRoute(agentId)}/run`,
      schema: DeepAgentRunViewSchema,
    }),

  /** The session's tasks by number and its delegations in order; both empty for an agent without them. */
  getAgentTasks: (agentId: string): Promise<AgentTasksView> =>
    apiRequest({
      path: `${agentRoute(agentId)}/tasks`,
      schema: AgentTasksViewSchema,
    }),

  sendAgentMessage: async (
    agentId: string,
    text: string,
    sendKey: string,
    /** What only a CLI takes: files and the model it runs on from its next turn. */
    forCli: Pick<SendMessageRequest, 'files' | 'cli'>,
  ): Promise<SendMessageResponse> => {
    const body: SendMessageRequest = { text, sendKey, ...forCli };
    return apiRequest({
      path: `${agentRoute(agentId)}/messages`,
      method: 'POST',
      body,
      schema: SendMessageResponseSchema,
    });
  },

  interruptAgent: (agentId: string): Promise<InterruptResponse> =>
    apiRequest({
      path: `${agentRoute(agentId)}/interrupt`,
      method: 'POST',
      schema: InterruptResponseSchema,
    }),

  stopAgent: (agentId: string): Promise<StopResponse> =>
    apiRequest({
      path: `${agentRoute(agentId)}/stop`,
      method: 'POST',
      schema: StopResponseSchema,
    }),

  /** 201: the new agent; 409 `NOT_FINISHED` / `PARENT_FINISHED` surfaces as `http` with that code. */
  restartAgent: (agentId: string): Promise<RestartResponse> =>
    apiRequest({
      path: `${agentRoute(agentId)}/restart`,
      method: 'POST',
      schema: RestartResponseSchema,
    }),
};
