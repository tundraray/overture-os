import { createAgentApi } from './agent-api';
import { createDocumentApi } from './document-api';
import type { ZodType } from 'zod';
import {
  AgentNodeSchema,
  ArchiveResponseSchema,
  ConversationSearchResponseSchema,
  ConversationViewSchema,
  DecisionResponseSchema,
  FileSummarySchema,
  ThreadFilesResponseSchema,
  type ToolPair,
  type ThreadFilesResponse,
  InterruptResponseSchema,
  ModelChoiceSchema,
  MyModelsSchema,
  PromptHistoryResponseSchema,
  ThreadOutlineResponseSchema,
  ThreadForksResponseSchema,
  MentionOptionsResponseSchema,
  DelayedMessageSchema,
  SendDelayedResponseSchema,
  SectionSchema,
  SendMessageResponseSchema,
  ThreadListResponseSchema,
  ThreadSummarySchema,
  type AgentNode,
  type ArchiveResponse,
  type ConversationSearchResponse,
  type ConversationView,
  type DecisionRequest,
  type DecisionResponse,
  type ForkRequest,
  type HistoryQuery,
  type InterruptResponse,
  type MarkSeenRequest,
  type ModelChoice,
  type MyModels,
  type NotificationLevel,
  type RenameThreadRequest,
  type PromptHistoryResponse,
  type ThreadOutlineResponse,
  type ThreadForksResponse,
  type PromptHistoryQuery,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
  type DelayMessageRequest,
  type DelayedMessage,
  type SendDelayedResponse,
  type MentionRef,
  type ToolChoice,
  type Section,
  type SectionNameRequest,
  type SectionOrderRequest,
  type SendMessageResponse,
  type SendThreadMessageRequest,
  type ThreadArchivedRequest,
  type ThreadListQuery,
  type ThreadListResponse,
  type ThreadNotificationLevelRequest,
  type ThreadPlaceRequest,
  type ThreadSummary,
} from '@overture-os/contracts';

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ApiRequestInput<T> = {
  path: string;
  method?: ApiMethod;
  body?: unknown;
  /** Response schema; without it the body is not read (204 and other bodiless answers). */
  schema?: ZodType<T>;
};

export type JsonRequest<T> = ApiRequestInput<T> & { schema: ZodType<T> };
export type EmptyRequest = ApiRequestInput<never> & { schema?: undefined };
export type ChatRequest = {
  <T>(input: JsonRequest<T>): Promise<T>;
  (input: EmptyRequest): Promise<void>;
};

export function requestBody(
  body: unknown,
): Pick<RequestInit, 'headers' | 'body'> {
  if (body === undefined || body instanceof FormData) return { body };
  return {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function fileUpload(file: File) {
  const body = new FormData();
  body.append('file', file);
  return {
    method: 'POST' as const,
    path: '/api/files',
    body,
    schema: FileSummarySchema,
  };
}

/** The address of a file's bytes: its download, and the `<img>` of a picture. */
export const fileContentUrl = (fileId: string): string =>
  `/api/files/${encodeURIComponent(fileId)}/content`;

export const threadRoute = (threadId: string): string =>
  `/api/threads/${encodeURIComponent(threadId)}`;

export function historyQuery({ beforeSeq, afterSeq }: HistoryQuery): string {
  const params = new URLSearchParams();
  if (beforeSeq !== undefined) params.set('beforeSeq', `${beforeSeq}`);
  if (afterSeq !== undefined) params.set('afterSeq', `${afterSeq}`);
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

export function createChatApi(apiRequest: ChatRequest) {
  /**
   * GET /api/threads: a page of the list after `cursor`; with `filter: 'attention'` a page of the notification centre.
   */
  async function listThreads({
    cursor,
    filter,
  }: ThreadListQuery = {}): Promise<ThreadListResponse> {
    const params = new URLSearchParams();
    if (filter !== undefined) params.set('filter', filter);
    if (cursor !== undefined) params.set('cursor', cursor);
    const query = params.size === 0 ? '' : `?${params.toString()}`;
    return apiRequest({
      path: `/api/threads${query}`,
      schema: ThreadListResponseSchema,
    });
  }

  /** GET /api/mentions: the conversations, documents and tasks a message may mention (composer-context KD-2). */
  async function mentionOptions({
    q,
    threadId,
  }: MentionOptionsQuery): Promise<MentionOptionsResponse> {
    const params = new URLSearchParams();
    if (q !== undefined && q !== '') params.set('q', q);
    if (threadId !== undefined) params.set('threadId', threadId);
    const query = params.toString();
    return apiRequest({
      path: `/api/mentions${query === '' ? '' : `?${query}`}`,
      schema: MentionOptionsResponseSchema,
    });
  }

  /** A delayed message as the field holds it: no tools, files or mentions are empty lists. */
  type DelayedInput = {
    text: string;
    sendAt: string;
    tools: readonly ToolChoice[];
    files: readonly string[];
    mentions: readonly MentionRef[];
  };

  /**
   * 201: the message waits for `sendAt` (composer-context KD-5). `tools`, `files` and `mentions` go only when not
   * empty, as a send's fields do. 400 `SEND_AT_PASSED`; 404 `THREAD_NOT_FOUND`, `FILE_NOT_FOUND`, `RECORD_NOT_FOUND`.
   */
  async function delayMessage(
    threadId: string,
    { text, sendAt, tools, files, mentions }: DelayedInput,
  ): Promise<DelayedMessage> {
    const body: DelayMessageRequest = {
      text,
      sendAt,
      ...(tools.length > 0 && { tools: [...tools] }),
      ...(files.length > 0 && { files: [...files] }),
      ...(mentions.length > 0 && { mentions: [...mentions] }),
    };
    return apiRequest({
      path: `${threadRoute(threadId)}/delayed`,
      method: 'POST',
      body,
      schema: DelayedMessageSchema,
    });
  }

  const delayedRoute = (threadId: string, delayedId: string): string =>
    `${threadRoute(threadId)}/delayed/${encodeURIComponent(delayedId)}`;

  /** 200: `refusal` null — sent, the row is gone; a reason — refused, the row keeps it. 404 `DELAYED_NOT_FOUND`. */
  async function sendDelayed(
    threadId: string,
    delayedId: string,
  ): Promise<SendDelayedResponse> {
    return apiRequest({
      path: `${delayedRoute(threadId, delayedId)}/send`,
      method: 'POST',
      schema: SendDelayedResponseSchema,
    });
  }

  /** 204: the delayed message will never go. 404 `DELAYED_NOT_FOUND`: it already went or was deleted. */
  async function deleteDelayed(
    threadId: string,
    delayedId: string,
  ): Promise<void> {
    await apiRequest({
      path: delayedRoute(threadId, delayedId),
      method: 'DELETE',
    });
  }

  /**
   * GET /api/prompts: one page of the user's sent texts, starred first (composer-context KD-7); `threadId` — only that
   * conversation, `cursor` — the previous page's `nextCursor`.
   */
  async function listPrompts({
    q,
    threadId,
    cursor,
  }: PromptHistoryQuery): Promise<PromptHistoryResponse> {
    const params = new URLSearchParams();
    if (q !== undefined && q !== '') params.set('q', q);
    if (threadId !== undefined) params.set('threadId', threadId);
    if (cursor !== undefined) params.set('cursor', cursor);
    const query = params.toString();
    return apiRequest({
      path: `/api/prompts${query === '' ? '' : `?${query}`}`,
      schema: PromptHistoryResponseSchema,
    });
  }

  async function getThreadForks(
    threadId: string,
  ): Promise<ThreadForksResponse> {
    return apiRequest({
      path: `${threadRoute(threadId)}/forks`,
      schema: ThreadForksResponseSchema,
    });
  }

  /** The conversation's outline (history-organisation FR-13): every user message and main-agent answer, by `seq`. */
  async function getThreadOutline(
    threadId: string,
  ): Promise<ThreadOutlineResponse> {
    return apiRequest({
      path: `${threadRoute(threadId)}/outline`,
      schema: ThreadOutlineResponseSchema,
    });
  }

  /** 202 without a body: the root compacts its history (context-compaction Flow 4); 409 `COMPACT_NOT_AVAILABLE`, 404 `THREAD_NOT_FOUND`. */
  async function compactThread(threadId: string): Promise<void> {
    await apiRequest({
      path: `${threadRoute(threadId)}/compact`,
      method: 'POST',
    });
  }

  async function createThread(): Promise<ThreadSummary> {
    return apiRequest({
      path: '/api/threads',
      method: 'POST',
      schema: ThreadSummarySchema,
    });
  }

  async function getConversation(
    threadId: string,
    query: HistoryQuery,
  ): Promise<ConversationView> {
    return apiRequest({
      path: `${threadRoute(threadId)}/history${historyQuery(query)}`,
      schema: ConversationViewSchema,
    });
  }

  /** What a conversation's message carries besides its text: its tools, files and mentions, and the first message's choice. */
  type ThreadMessageFields = Omit<SendThreadMessageRequest, 'text' | 'sendKey'>;

  /**
   * 202: the message is queued; `messageId` is null for the conversation's first message and for a repeat of
   * `sendKey`. Only the fields set in `fields` are sent. The server picks the model when none is specified.
   */
  async function sendThreadMessage(
    threadId: string,
    text: string,
    sendKey: string,
    fields: ThreadMessageFields = {},
  ): Promise<SendMessageResponse> {
    const body: SendThreadMessageRequest = { text, sendKey, ...fields };
    return apiRequest({
      path: `${threadRoute(threadId)}/messages`,
      method: 'POST',
      body,
      schema: SendMessageResponseSchema,
    });
  }

  /**
   * GET /api/search: one page of matches for `q`; `cursor` is the previous page's `nextCursor`, `archived` — only the
   * archived conversations, `threadId` — only that conversation.
   */
  async function searchConversations(
    q: string,
    {
      cursor,
      archived = false,
      threadId,
    }: { cursor?: string; archived?: boolean; threadId?: string } = {},
  ): Promise<ConversationSearchResponse> {
    const params = new URLSearchParams({ q });
    if (cursor !== undefined) params.set('cursor', cursor);
    if (archived) params.set('archived', 'true');
    if (threadId !== undefined) params.set('threadId', threadId);
    return apiRequest({
      path: `/api/search?${params.toString()}`,
      schema: ConversationSearchResponseSchema,
    });
  }

  const starRoute = (threadId: string, seq: number): string =>
    `${threadRoute(threadId)}/messages/${seq}/star`;

  /** 204: the user's message is starred; a repeat changes nothing. 404 `THREAD_NOT_FOUND` or `MESSAGE_NOT_FOUND`. */
  async function starMessage(threadId: string, seq: number): Promise<void> {
    await apiRequest({ path: starRoute(threadId, seq), method: 'PUT' });
  }

  /** 204: the star is taken off every message of the user's with this one's text. */
  async function unstarMessage(threadId: string, seq: number): Promise<void> {
    await apiRequest({ path: starRoute(threadId, seq), method: 'DELETE' });
  }

  async function getThread(threadId: string): Promise<ThreadSummary> {
    return apiRequest({
      path: threadRoute(threadId),
      schema: ThreadSummarySchema,
    });
  }

  function renameThread({
    threadId,
    title,
  }: RenameThreadRequest & { threadId: string }): Promise<ThreadSummary> {
    return apiRequest({
      path: threadRoute(threadId),
      method: 'PATCH',
      body: { title },
      schema: ThreadSummarySchema,
    });
  }

  function regenerateTitle(threadId: string): Promise<ThreadSummary> {
    return apiRequest({
      path: `${threadRoute(threadId)}/title`,
      method: 'POST',
      schema: ThreadSummarySchema,
    });
  }

  function deleteThread(threadId: string): Promise<void> {
    return apiRequest({ path: threadRoute(threadId), method: 'DELETE' });
  }

  function getThreadAgents(threadId: string): Promise<AgentNode[]> {
    return apiRequest({
      path: `${threadRoute(threadId)}/agents`,
      schema: AgentNodeSchema.array(),
    });
  }

  /** 204: every conversation of the user with a new answer or a failure is marked seen (attention-push KD-3). */
  async function markAllSeen(): Promise<void> {
    await apiRequest({ path: '/api/threads/seen', method: 'PUT' });
  }

  /**
   * 204: the conversation's «seen through» mark rose to `throughSeq` (improvements KD-4), or without it to the root's last
   * entry (read-marks KD-1); it never goes down.
   */
  async function markSeen(
    threadId: string,
    throughSeq?: number,
  ): Promise<void> {
    const body: MarkSeenRequest =
      throughSeq === undefined ? {} : { throughSeq };
    await apiRequest({
      path: `${threadRoute(threadId)}/seen`,
      method: 'PUT',
      body,
    });
  }

  /** 204: the mark stands before the main agent's last answer, never higher than it was (read-marks KD-2). */
  async function markUnread(threadId: string): Promise<void> {
    await apiRequest({
      path: `${threadRoute(threadId)}/unread`,
      method: 'PUT',
    });
  }

  /** 204: the conversation's own notification level, `null` — as the user's default (live-feed KD-7). */
  async function setNotificationLevel(
    threadId: string,
    level: NotificationLevel | null,
  ): Promise<void> {
    const body: ThreadNotificationLevelRequest = { level };
    await apiRequest({
      path: `${threadRoute(threadId)}/notification-level`,
      method: 'PUT',
      body,
    });
  }

  const sectionRoute = (sectionId: string): string =>
    `/api/sections/${encodeURIComponent(sectionId)}`;

  /** 201: a section of the user's, last in his order. */
  async function createSection(name: string): Promise<Section> {
    const body: SectionNameRequest = { name };
    return apiRequest({
      path: '/api/sections',
      method: 'POST',
      body,
      schema: SectionSchema,
    });
  }

  async function renameSection(
    sectionId: string,
    name: string,
  ): Promise<Section> {
    const body: SectionNameRequest = { name };
    return apiRequest({
      path: sectionRoute(sectionId),
      method: 'PATCH',
      body,
      schema: SectionSchema,
    });
  }

  /** 204: the section is gone and its conversations stand in the dates groups. */
  async function deleteSection(sectionId: string): Promise<void> {
    await apiRequest({ path: sectionRoute(sectionId), method: 'DELETE' });
  }

  /** 204: the user's sections stand in this order; the whole list goes in one request (owner-ordered-list.md). */
  async function orderSections(sectionIds: readonly string[]): Promise<void> {
    const body: SectionOrderRequest = { sectionIds: [...sectionIds] };
    await apiRequest({ path: '/api/sections/order', method: 'PUT', body });
  }

  function placeThread(
    threadId: string,
    body: ThreadPlaceRequest,
  ): Promise<void> {
    return apiRequest({
      path: `${threadRoute(threadId)}/place`,
      method: 'PUT',
      body,
    });
  }

  /**
   * 201: the fork; 409 `FORK_REFUSED` carries its `reason`. Without `body` the whole conversation is forked; `throughSeq`
   * forks it through that message, `edit` replaces a user's message.
   */
  async function forkThread(
    threadId: string,
    body?: ForkRequest,
  ): Promise<ThreadSummary> {
    return apiRequest({
      path: `${threadRoute(threadId)}/fork`,
      method: 'POST',
      body,
      schema: ThreadSummarySchema,
    });
  }

  /** 204: `true` archives the conversation now, `false` takes it out of the archive; its place stays. */
  async function setThreadArchived(
    threadId: string,
    archived: boolean,
  ): Promise<void> {
    const body: ThreadArchivedRequest = { archived };
    await apiRequest({
      path: `${threadRoute(threadId)}/archived`,
      method: 'PUT',
      body,
    });
  }

  /** GET /api/archive: a page of the user's archived conversations, last archived first. */
  async function listArchive(cursor?: string): Promise<ArchiveResponse> {
    const query =
      cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    return apiRequest({
      path: `/api/archive${query}`,
      schema: ArchiveResponseSchema,
    });
  }

  async function setThreadModel(
    threadId: string,
    choice: ModelChoice,
  ): Promise<ModelChoice> {
    return apiRequest({
      path: `${threadRoute(threadId)}/model`,
      method: 'PUT',
      body: choice,
      schema: ModelChoiceSchema,
    });
  }

  async function interruptThread(threadId: string): Promise<InterruptResponse> {
    return apiRequest({
      path: `${threadRoute(threadId)}/interrupt`,
      method: 'POST',
      schema: InterruptResponseSchema,
    });
  }

  function retryThread(threadId: string): Promise<void> {
    return apiRequest({
      path: `${threadRoute(threadId)}/retry`,
      method: 'POST',
    });
  }

  function decide(
    decisionId: string,
    decision: DecisionRequest,
  ): Promise<DecisionResponse> {
    return apiRequest({
      path: `/api/decisions/${encodeURIComponent(decisionId)}`,
      method: 'POST',
      body: decision,
      schema: DecisionResponseSchema,
    });
  }

  /** The models allowed to the user now, with this month's spend, quota and remaining, by name. */
  async function models(): Promise<MyModels> {
    return apiRequest({ path: '/api/access/models', schema: MyModelsSchema });
  }

  /** The conversation's files, newest first (conversation-files KD-6): attachments and the files its agents saved. */
  async function listThreadFiles(
    threadId: string,
  ): Promise<ThreadFilesResponse> {
    return apiRequest({
      path: `${threadRoute(threadId)}/files`,
      schema: ThreadFilesResponseSchema,
    });
  }

  /** 204: the pair is no longer allowed to the conversation, also when it was not. 404 `THREAD_NOT_FOUND`. */
  async function revokeTool(threadId: string, pair: ToolPair): Promise<void> {
    await apiRequest({
      path: `${threadRoute(threadId)}/granted-tools/revoke`,
      method: 'POST',
      body: pair,
    });
  }

  return {
    ...createAgentApi(apiRequest),
    ...createDocumentApi(apiRequest),
    listThreadFiles,
    revokeTool,
    listThreads,
    mentionOptions,
    delayMessage,
    sendDelayed,
    deleteDelayed,
    listPrompts,
    getThreadForks,
    getThreadOutline,
    compactThread,
    createThread,
    getConversation,
    sendThreadMessage,
    searchConversations,
    starMessage,
    unstarMessage,
    getThread,
    renameThread,
    regenerateTitle,
    deleteThread,
    getThreadAgents,
    markSeen,
    markAllSeen,
    markUnread,
    setNotificationLevel,
    createSection,
    renameSection,
    deleteSection,
    orderSections,
    placeThread,
    forkThread,
    setThreadArchived,
    listArchive,
    setThreadModel,
    interruptThread,
    retryThread,
    decide,
    models,
  };
}

export type ChatApi = ReturnType<typeof createChatApi>;

/** Only the first accepted message creates history. Subscribe before sending it. */
export async function startThread({
  api,
  markReady,
  watch,
}: {
  api: Pick<ChatApi, 'createThread'>;
  markReady: (threadId: string) => void;
  watch: (threadId: string) => Promise<void>;
}): Promise<ThreadSummary> {
  const thread = await api.createThread();
  markReady(thread.id);
  await watch(thread.id);
  return thread;
}
