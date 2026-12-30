import {
  AgentNodeSchema,
  ArchiveResponseSchema,
  AwaitingCountSchema,
  ConversationSearchResponseSchema,
  ConversationViewSchema,
  DecisionResponseSchema,
  DelayedMessageSchema,
  InterruptResponseSchema,
  MentionOptionsResponseSchema,
  ModelChoiceSchema,
  MyModelsSchema,
  PromptHistoryResponseSchema,
  SectionSchema,
  SendDelayedResponseSchema,
  SendMessageResponseSchema,
  ThreadFilesResponseSchema,
  ThreadForksResponseSchema,
  ThreadListResponseSchema,
  ThreadOutlineResponseSchema,
  ThreadSummarySchema,
  type AgentNode,
  type ArchiveResponse,
  type AwaitingCount,
  type ConversationSearchResponse,
  type ConversationView,
  type DecisionRequest,
  type DecisionResponse,
  type DelayedMessage,
  type DelayMessageRequest,
  type ForkRequest,
  type HistoryQuery,
  type InterruptResponse,
  type MarkSeenRequest,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
  type MentionRef,
  type ModelChoice,
  type MyModels,
  type NotificationLevel,
  type PromptHistoryQuery,
  type PromptHistoryResponse,
  type RenameThreadRequest,
  type Screen,
  type Section,
  type SectionNameRequest,
  type SectionOrderRequest,
  type SendDelayedResponse,
  type SendMessageResponse,
  type SendThreadMessageRequest,
  type ThreadArchivedRequest,
  type ThreadFilesResponse,
  type ThreadForksResponse,
  type ThreadListQuery,
  type ThreadListResponse,
  type ThreadNotificationLevelRequest,
  type ThreadOutlineResponse,
  type ThreadPlaceRequest,
  type ThreadSummary,
  type ToolChoice,
  type ToolPair,
} from '@overture-os/contracts';

import { agentApi } from './agent-api';
import { apiRequest, historyQuery } from './api-request';
import { documentApi } from './document-api';

/** The address of a file's bytes: its download, and the `<img>` of a picture. */
export const fileContentUrl = (fileId: string): string =>
  `/api/files/${encodeURIComponent(fileId)}/content`;

export const threadRoute = (threadId: string): string =>
  `/api/threads/${encodeURIComponent(threadId)}`;

/** A delayed message as the field holds it: no tools, files or mentions are empty lists. */
type DelayedInput = {
  text: string;
  sendAt: string;
  tools: readonly ToolChoice[];
  files: readonly string[];
  mentions: readonly MentionRef[];
  screen: Screen | undefined;
};

/** What a conversation's message carries besides its text: its tools, files and mentions, and the first message's choice. */
type ThreadMessageFields = Omit<SendThreadMessageRequest, 'text' | 'sendKey'>;

const delayedRoute = (threadId: string, delayedId: string): string =>
  `${threadRoute(threadId)}/delayed/${encodeURIComponent(delayedId)}`;

const starRoute = (threadId: string, seq: number): string =>
  `${threadRoute(threadId)}/messages/${seq}/star`;

const sectionRoute = (sectionId: string): string =>
  `/api/sections/${encodeURIComponent(sectionId)}`;

export const chatApi = {
  ...agentApi,
  ...documentApi,
  /**
   * GET /api/threads: a page of the list after `cursor`; with `filter: 'attention'` a page of the notification centre.
   */
  listThreads: async ({
    cursor,
    filter,
  }: ThreadListQuery = {}): Promise<ThreadListResponse> => {
    const params = new URLSearchParams();
    if (filter !== undefined) params.set('filter', filter);
    if (cursor !== undefined) params.set('cursor', cursor);
    const query = params.size === 0 ? '' : `?${params.toString()}`;
    return apiRequest({
      path: `/api/threads${query}`,
      schema: ThreadListResponseSchema,
    });
  },

  /** GET /api/mentions: the conversations, documents and tasks a message may mention. */
  mentionOptions: async ({
    q,
    threadId,
  }: MentionOptionsQuery): Promise<MentionOptionsResponse> => {
    const params = new URLSearchParams();
    if (q !== undefined && q !== '') params.set('q', q);
    if (threadId !== undefined) params.set('threadId', threadId);
    const query = params.toString();
    return apiRequest({
      path: `/api/mentions${query === '' ? '' : `?${query}`}`,
      schema: MentionOptionsResponseSchema,
    });
  },

  /**
   * 201: the message waits for `sendAt`. `tools`, `files` and `mentions` go only when not
   * empty, as a send's fields do. 400 `SEND_AT_PASSED`; 404 `THREAD_NOT_FOUND`, `FILE_NOT_FOUND`, `RECORD_NOT_FOUND`.
   */
  delayMessage: async (
    threadId: string,
    { text, sendAt, tools, files, mentions, screen }: DelayedInput,
  ): Promise<DelayedMessage> => {
    const body: DelayMessageRequest = {
      text,
      sendAt,
      ...(tools.length > 0 && { tools: [...tools] }),
      ...(files.length > 0 && { files: [...files] }),
      ...(mentions.length > 0 && { mentions: [...mentions] }),
      ...(screen !== undefined && { screen }),
    };
    return apiRequest({
      path: `${threadRoute(threadId)}/delayed`,
      method: 'POST',
      body,
      schema: DelayedMessageSchema,
    });
  },

  /** 200: `refusal` null — sent, the row is gone; a reason — refused, the row keeps it. 404 `DELAYED_NOT_FOUND`. */
  sendDelayed: (
    threadId: string,
    delayedId: string,
  ): Promise<SendDelayedResponse> =>
    apiRequest({
      path: `${delayedRoute(threadId, delayedId)}/send`,
      method: 'POST',
      schema: SendDelayedResponseSchema,
    }),

  /** 204: the delayed message will never go. 404 `DELAYED_NOT_FOUND`: it already went or was deleted. */
  deleteDelayed: (threadId: string, delayedId: string): Promise<void> =>
    apiRequest({
      path: delayedRoute(threadId, delayedId),
      method: 'DELETE',
    }),

  /**
   * GET /api/prompts: one page of the user's sent texts, starred first; `threadId` — only that
   * conversation, `cursor` — the previous page's `nextCursor`.
   */
  listPrompts: async ({
    q,
    threadId,
    cursor,
  }: PromptHistoryQuery): Promise<PromptHistoryResponse> => {
    const params = new URLSearchParams();
    if (q !== undefined && q !== '') params.set('q', q);
    if (threadId !== undefined) params.set('threadId', threadId);
    if (cursor !== undefined) params.set('cursor', cursor);
    const query = params.toString();
    return apiRequest({
      path: `/api/prompts${query === '' ? '' : `?${query}`}`,
      schema: PromptHistoryResponseSchema,
    });
  },

  getThreadForks: (threadId: string): Promise<ThreadForksResponse> =>
    apiRequest({
      path: `${threadRoute(threadId)}/forks`,
      schema: ThreadForksResponseSchema,
    }),

  /** The conversation's outline: every user message and main-agent answer, by `seq`. */
  getThreadOutline: (threadId: string): Promise<ThreadOutlineResponse> =>
    apiRequest({
      path: `${threadRoute(threadId)}/outline`,
      schema: ThreadOutlineResponseSchema,
    }),

  /** 202 without a body: the root compacts its history (context-compaction Flow 4); 409 `COMPACT_NOT_AVAILABLE`, 404 `THREAD_NOT_FOUND`. */
  compactThread: (threadId: string): Promise<void> =>
    apiRequest({
      path: `${threadRoute(threadId)}/compact`,
      method: 'POST',
    }),

  createThread: (): Promise<ThreadSummary> =>
    apiRequest({
      path: '/api/threads',
      method: 'POST',
      schema: ThreadSummarySchema,
    }),

  getConversation: (
    threadId: string,
    query: HistoryQuery,
  ): Promise<ConversationView> =>
    apiRequest({
      path: `${threadRoute(threadId)}/history${historyQuery(query)}`,
      schema: ConversationViewSchema,
    }),

  /**
   * 202: the message is queued; `messageId` is null for the conversation's first message and for a repeat of
   * `sendKey`. Only the fields set in `fields` are sent. The server picks the model when none is specified.
   */
  sendThreadMessage: async (
    threadId: string,
    text: string,
    sendKey: string,
    fields: ThreadMessageFields = {},
  ): Promise<SendMessageResponse> => {
    const body: SendThreadMessageRequest = { text, sendKey, ...fields };
    return apiRequest({
      path: `${threadRoute(threadId)}/messages`,
      method: 'POST',
      body,
      schema: SendMessageResponseSchema,
    });
  },

  /**
   * GET /api/search: one page of matches for `q`; `cursor` is the previous page's `nextCursor`, `archived` — only the
   * archived conversations, `threadId` — only that conversation.
   */
  searchConversations: async (
    q: string,
    {
      cursor,
      archived = false,
      threadId,
    }: { cursor?: string; archived?: boolean; threadId?: string } = {},
  ): Promise<ConversationSearchResponse> => {
    const params = new URLSearchParams({ q });
    if (cursor !== undefined) params.set('cursor', cursor);
    if (archived) params.set('archived', 'true');
    if (threadId !== undefined) params.set('threadId', threadId);
    return apiRequest({
      path: `/api/search?${params.toString()}`,
      schema: ConversationSearchResponseSchema,
    });
  },

  /** 204: the user's message is starred; a repeat changes nothing. 404 `THREAD_NOT_FOUND` or `MESSAGE_NOT_FOUND`. */
  starMessage: (threadId: string, seq: number): Promise<void> =>
    apiRequest({ path: starRoute(threadId, seq), method: 'PUT' }),

  /** 204: the star is taken off every message of the user's with this one's text. */
  unstarMessage: (threadId: string, seq: number): Promise<void> =>
    apiRequest({ path: starRoute(threadId, seq), method: 'DELETE' }),

  getThread: (threadId: string): Promise<ThreadSummary> =>
    apiRequest({
      path: threadRoute(threadId),
      schema: ThreadSummarySchema,
    }),

  renameThread: ({
    threadId,
    title,
  }: RenameThreadRequest & { threadId: string }): Promise<ThreadSummary> =>
    apiRequest({
      path: threadRoute(threadId),
      method: 'PATCH',
      body: { title },
      schema: ThreadSummarySchema,
    }),

  regenerateTitle: (threadId: string): Promise<ThreadSummary> =>
    apiRequest({
      path: `${threadRoute(threadId)}/title`,
      method: 'POST',
      schema: ThreadSummarySchema,
    }),

  deleteThread: (threadId: string): Promise<void> =>
    apiRequest({ path: threadRoute(threadId), method: 'DELETE' }),

  getThreadAgents: (threadId: string): Promise<AgentNode[]> =>
    apiRequest({
      path: `${threadRoute(threadId)}/agents`,
      schema: AgentNodeSchema.array(),
    }),

  /** The decisions waiting for the user in all their conversations. */
  getAwaitingCount: (): Promise<AwaitingCount> =>
    apiRequest({
      path: '/api/agents/awaiting',
      schema: AwaitingCountSchema,
    }),

  /** 204: every conversation of the user with a new answer or a failure is marked seen. */
  markAllSeen: (): Promise<void> =>
    apiRequest({ path: '/api/threads/seen', method: 'PUT' }),

  /**
   * 204: the conversation's «seen through» mark rose to `throughSeq`, or without it to the root's last
   * entry; it never goes down.
   */
  markSeen: async (threadId: string, throughSeq?: number): Promise<void> => {
    const body: MarkSeenRequest =
      throughSeq === undefined ? {} : { throughSeq };
    await apiRequest({
      path: `${threadRoute(threadId)}/seen`,
      method: 'PUT',
      body,
    });
  },

  /** 204: the mark stands before the main agent's last answer, never higher than it was. */
  markUnread: (threadId: string): Promise<void> =>
    apiRequest({
      path: `${threadRoute(threadId)}/unread`,
      method: 'PUT',
    }),

  /** 204: the conversation's own notification level, `null` — as the user's default. */
  setNotificationLevel: async (
    threadId: string,
    level: NotificationLevel | null,
  ): Promise<void> => {
    const body: ThreadNotificationLevelRequest = { level };
    await apiRequest({
      path: `${threadRoute(threadId)}/notification-level`,
      method: 'PUT',
      body,
    });
  },

  /** 201: a section of the user's, last in his order. */
  createSection: async (name: string): Promise<Section> => {
    const body: SectionNameRequest = { name };
    return apiRequest({
      path: '/api/sections',
      method: 'POST',
      body,
      schema: SectionSchema,
    });
  },

  renameSection: async (sectionId: string, name: string): Promise<Section> => {
    const body: SectionNameRequest = { name };
    return apiRequest({
      path: sectionRoute(sectionId),
      method: 'PATCH',
      body,
      schema: SectionSchema,
    });
  },

  /** 204: the section is gone and its conversations stand in the dates groups. */
  deleteSection: (sectionId: string): Promise<void> =>
    apiRequest({ path: sectionRoute(sectionId), method: 'DELETE' }),

  /** 204: the user's sections stand in this order; the whole list goes in one request (owner-ordered-list.md). */
  orderSections: async (sectionIds: readonly string[]): Promise<void> => {
    const body: SectionOrderRequest = { sectionIds: [...sectionIds] };
    await apiRequest({ path: '/api/sections/order', method: 'PUT', body });
  },

  placeThread: (threadId: string, body: ThreadPlaceRequest): Promise<void> =>
    apiRequest({
      path: `${threadRoute(threadId)}/place`,
      method: 'PUT',
      body,
    }),

  /**
   * 201: the fork; 409 `FORK_REFUSED` carries its `reason`. Without `body` the whole conversation is forked; `throughSeq`
   * forks it through that message, `edit` replaces a user's message.
   */
  forkThread: (threadId: string, body?: ForkRequest): Promise<ThreadSummary> =>
    apiRequest({
      path: `${threadRoute(threadId)}/fork`,
      method: 'POST',
      body,
      schema: ThreadSummarySchema,
    }),

  /** 204: `true` archives the conversation now, `false` takes it out of the archive; its place stays. */
  setThreadArchived: async (
    threadId: string,
    archived: boolean,
  ): Promise<void> => {
    const body: ThreadArchivedRequest = { archived };
    await apiRequest({
      path: `${threadRoute(threadId)}/archived`,
      method: 'PUT',
      body,
    });
  },

  /** GET /api/archive: a page of the user's archived conversations, last archived first. */
  listArchive: async (cursor?: string): Promise<ArchiveResponse> => {
    const query =
      cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    return apiRequest({
      path: `/api/archive${query}`,
      schema: ArchiveResponseSchema,
    });
  },

  setThreadModel: (
    threadId: string,
    choice: ModelChoice,
  ): Promise<ModelChoice> =>
    apiRequest({
      path: `${threadRoute(threadId)}/model`,
      method: 'PUT',
      body: choice,
      schema: ModelChoiceSchema,
    }),

  interruptThread: (threadId: string): Promise<InterruptResponse> =>
    apiRequest({
      path: `${threadRoute(threadId)}/interrupt`,
      method: 'POST',
      schema: InterruptResponseSchema,
    }),

  retryThread: (threadId: string): Promise<void> =>
    apiRequest({
      path: `${threadRoute(threadId)}/retry`,
      method: 'POST',
    }),

  decide: (
    decisionId: string,
    decision: DecisionRequest,
  ): Promise<DecisionResponse> =>
    apiRequest({
      path: `/api/decisions/${encodeURIComponent(decisionId)}`,
      method: 'POST',
      body: decision,
      schema: DecisionResponseSchema,
    }),

  /** The models allowed to the user now, with this month's spend, quota and remaining, by name. */
  models: (): Promise<MyModels> =>
    apiRequest({ path: '/api/access/models', schema: MyModelsSchema }),

  /** The conversation's files, newest first: attachments and the files its agents saved. */
  listThreadFiles: (threadId: string): Promise<ThreadFilesResponse> =>
    apiRequest({
      path: `${threadRoute(threadId)}/files`,
      schema: ThreadFilesResponseSchema,
    }),

  /** 204: the pair is no longer allowed to the conversation, also when it was not. 404 `THREAD_NOT_FOUND`. */
  revokeTool: (threadId: string, pair: ToolPair): Promise<void> =>
    apiRequest({
      path: `${threadRoute(threadId)}/granted-tools/revoke`,
      method: 'POST',
      body: pair,
    }),
};

export type ChatApi = typeof chatApi;
