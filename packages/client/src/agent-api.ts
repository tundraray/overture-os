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
  type InheritedHistory,
  type InterruptResponse,
  type RestartResponse,
  type SendMessageResponse,
  type StopResponse,
  type HistoryQuery,
  type SendMessageRequest,
} from '@overture-os/contracts';
import { historyQuery, type ChatRequest } from './chat-api';
const agentRoute = (agentId: string): string =>
  `/api/agents/${encodeURIComponent(agentId)}`;
export function createAgentApi(apiRequest: ChatRequest) {
  async function getAgentPage(
    agentId: string,
    query: HistoryQuery,
  ): Promise<AgentPageView> {
    return apiRequest({
      path: `${agentRoute(agentId)}/history${historyQuery(query)}`,
      schema: AgentPageViewSchema,
    });
  }

  async function getInherited(
    agentId: string,
    afterSeq: number,
  ): Promise<InheritedHistory> {
    return apiRequest({
      path: `${agentRoute(agentId)}/inherited${historyQuery({ afterSeq })}`,
      schema: InheritedHistorySchema,
    });
  }

  async function getRun(agentId: string): Promise<DeepAgentRunView> {
    return apiRequest({
      path: `${agentRoute(agentId)}/run`,
      schema: DeepAgentRunViewSchema,
    });
  }

  /** The session's tasks by number and its delegations in order; both empty for an agent without them. */
  async function getAgentTasks(agentId: string): Promise<AgentTasksView> {
    return apiRequest({
      path: `${agentRoute(agentId)}/tasks`,
      schema: AgentTasksViewSchema,
    });
  }

  async function sendAgentMessage(
    agentId: string,
    text: string,
    sendKey: string,
    /** What only a CLI takes: files and the model it runs on from its next turn. */
    forCli: Pick<SendMessageRequest, 'files' | 'cli'>,
  ): Promise<SendMessageResponse> {
    const body: SendMessageRequest = { text, sendKey, ...forCli };
    return apiRequest({
      path: `${agentRoute(agentId)}/messages`,
      method: 'POST',
      body,
      schema: SendMessageResponseSchema,
    });
  }

  async function interruptAgent(agentId: string): Promise<InterruptResponse> {
    return apiRequest({
      path: `${agentRoute(agentId)}/interrupt`,
      method: 'POST',
      schema: InterruptResponseSchema,
    });
  }

  async function stopAgent(agentId: string): Promise<StopResponse> {
    return apiRequest({
      path: `${agentRoute(agentId)}/stop`,
      method: 'POST',
      schema: StopResponseSchema,
    });
  }

  /** 201: the new agent; 409 `NOT_FINISHED` / `PARENT_FINISHED` surfaces as `http` with that code. */
  async function restartAgent(agentId: string): Promise<RestartResponse> {
    return apiRequest({
      path: `${agentRoute(agentId)}/restart`,
      method: 'POST',
      schema: RestartResponseSchema,
    });
  }
  return {
    getAgentPage,
    getInherited,
    getRun,
    getAgentTasks,
    sendAgentMessage,
    interruptAgent,
    stopAgent,
    restartAgent,
  };
}
