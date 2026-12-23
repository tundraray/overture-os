import { z } from 'zod';
import {
  AgentListPageSchema,
  ArchiveResponseSchema,
  AgentNodeSchema,
  AgentPageViewSchema,
  AgentTasksViewSchema,
  AwaitingCountSchema,
  ConversationSearchResponseSchema,
  ConversationViewSchema,
  DecisionResponseSchema,
  DelayedMessageSchema,
  DeepAgentRunViewSchema,
  DocumentSchema,
  DocumentVersionSchema,
  DocumentVersionsViewSchema,
  type DocumentVersion,
  type DocumentVersionsView,
  type AcceptProposalBody,
  type RevertDocumentBody,
  type SaveDocumentBody,
  InheritedHistorySchema,
  InterruptResponseSchema,
  MentionOptionsResponseSchema,
  ModelChoiceSchema,
  PromptHistoryResponseSchema,
  RestartResponseSchema,
  SectionSchema,
  SendDelayedResponseSchema,
  SendMessageResponseSchema,
  SpendResponseSchema,
  StopResponseSchema,
  ThreadDocumentsViewSchema,
  ThreadFilesResponseSchema,
  ThreadForksResponseSchema,
  ThreadListResponseSchema,
  ThreadOutlineResponseSchema,
  ThreadSummarySchema,
  type AgentListPage,
  type ArchiveResponse,
  type AgentNode,
  type AgentPageView,
  type AgentTasksView,
  type AwaitingCount,
  type ConversationSearchResponse,
  type ConversationView,
  type DecisionRequest,
  type DecisionResponse,
  type DelayedMessage,
  type DelayMessageRequest,
  type DeepAgentRunView,
  type Document,
  type ForkRequest,
  type HistoryQuery,
  type InheritedHistory,
  type InterruptResponse,
  type MarkSeenRequest,
  type ThreadListQuery,
  type MentionRef,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
  type NotificationLevel,
  type PromptHistoryQuery,
  type PromptHistoryResponse,
  type RenameThreadRequest,
  type RestartResponse,
  type Section,
  type SectionNameRequest,
  type SectionOrderRequest,
  type SendDelayedResponse,
  type SendMessageRequest,
  type SendThreadMessageRequest,
  type ModelChoice,
  type SendMessageResponse,
  type SpendResponse,
  type StopResponse,
  type ThreadDocumentsView,
  type ThreadFilesResponse,
  type ThreadForksResponse,
  type ThreadListResponse,
  type ThreadOutlineResponse,
  type ThreadArchivedRequest,
  type ThreadNotificationLevelRequest,
  type ThreadPlaceRequest,
  type ThreadSummary,
  type ToolChoice,
  type ToolPair,
  type FileSummary,
} from '@overture-os/contracts';
import { apiRequest, downloadFile, readFileBytes } from '@/lib/api/api-request';

const threadRoute = (threadId: string): string =>
  `/api/threads/${encodeURIComponent(threadId)}`;

/**
 * GET /api/threads: a page of the list after `cursor`; with `filter: 'attention'` a page of the notification centre
 * (attention-push KD-1).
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

/** 204: every conversation of the user with a new answer or a failure is marked seen (attention-push KD-3). */
async function markAllSeen(): Promise<void> {
  await apiRequest({ path: '/api/threads/seen', method: 'PUT' });
}

/**
 * GET /api/search: one page of matches for `q`; `cursor` is the previous page's `nextCursor`, `archived` — only the
 * archived conversations (history-organisation KD-5), `threadId` — only that conversation (chat-elements KD-5).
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

const starRoute = (threadId: string, seq: number): string =>
  `${threadRoute(threadId)}/messages/${seq}/star`;

/** 204: the user's message is starred; a repeat changes nothing. 404 `THREAD_NOT_FOUND` or `MESSAGE_NOT_FOUND`. */
async function starMessage(threadId: string, seq: number): Promise<void> {
  await apiRequest({ path: starRoute(threadId, seq), method: 'PUT' });
}

/** 204: the star is taken off every message of the user's with this one's text (design-server.md DC-12). */
async function unstarMessage(threadId: string, seq: number): Promise<void> {
  await apiRequest({ path: starRoute(threadId, seq), method: 'DELETE' });
}

async function getThread(threadId: string): Promise<ThreadSummary> {
  return apiRequest({
    path: threadRoute(threadId),
    schema: ThreadSummarySchema,
  });
}

async function createThread(): Promise<ThreadSummary> {
  return apiRequest({
    path: '/api/threads',
    method: 'POST',
    schema: ThreadSummarySchema,
  });
}

async function renameThread({
  threadId,
  title,
}: {
  threadId: string;
  title: string;
}): Promise<ThreadSummary> {
  const body: RenameThreadRequest = { title };
  return apiRequest({
    path: threadRoute(threadId),
    method: 'PATCH',
    body,
    schema: ThreadSummarySchema,
  });
}

/** 204 on success; 404 surfaces as kind `not_found` and the caller decides what it means. */
async function deleteThread(threadId: string): Promise<void> {
  await apiRequest({ path: threadRoute(threadId), method: 'DELETE' });
}

/**
 * 201: the fork; 409 `FORK_REFUSED` carries its `reason`. Without `body` the whole conversation is forked; `throughSeq`
 * forks it through that message, `edit` replaces a user's message (improvements design-web.md, KD-2).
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

/**
 * 204: the conversation's «seen through» mark rose to `throughSeq` (improvements KD-4), or without it to the root's last
 * entry (read-marks KD-1); it never goes down.
 */
async function markSeen(threadId: string, throughSeq?: number): Promise<void> {
  const body: MarkSeenRequest = throughSeq === undefined ? {} : { throughSeq };
  await apiRequest({
    path: `${threadRoute(threadId)}/seen`,
    method: 'PUT',
    body,
  });
}

/** 204: the mark stands before the main agent's last answer, never higher than it was (read-marks KD-2). */
async function markUnread(threadId: string): Promise<void> {
  await apiRequest({ path: `${threadRoute(threadId)}/unread`, method: 'PUT' });
}

/**
 * 200: the conversation with a title the model made from the user's last messages (read-marks KD-5). 409
 * `TITLE_SET_BY_HAND`, 502 `TITLE_NOT_GENERATED`; the title stays as it was.
 */
async function regenerateTitle(threadId: string): Promise<ThreadSummary> {
  return apiRequest({
    path: `${threadRoute(threadId)}/title`,
    method: 'POST',
    schema: ThreadSummarySchema,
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

/** 204: the conversation is pinned, in a section of the user's or in the dates groups (history-organisation KD-1). */
async function placeThread(
  threadId: string,
  body: ThreadPlaceRequest,
): Promise<void> {
  await apiRequest({
    path: `${threadRoute(threadId)}/place`,
    method: 'PUT',
    body,
  });
}

/** 204: `true` archives the conversation now, `false` takes it out of the archive; its place stays (KD-2). */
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

async function getThreadForks(threadId: string): Promise<ThreadForksResponse> {
  return apiRequest({
    path: `${threadRoute(threadId)}/forks`,
    schema: ThreadForksResponseSchema,
  });
}

const agentRoute = (agentId: string): string =>
  `/api/agents/${encodeURIComponent(agentId)}`;

/** The query of a history route (live-feed KD-5): none — the last window, `beforeSeq` — the window before it, `afterSeq` — the entries after it. */
function historyQuery({ beforeSeq, afterSeq }: HistoryQuery): string {
  const params = new URLSearchParams();
  if (beforeSeq !== undefined) params.set('beforeSeq', `${beforeSeq}`);
  if (afterSeq !== undefined) params.set('afterSeq', `${afterSeq}`);
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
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

async function getThreadAgents(threadId: string): Promise<AgentNode[]> {
  return apiRequest({
    path: `${threadRoute(threadId)}/agents`,
    schema: z.array(AgentNodeSchema),
  });
}

async function getThreadDocuments(
  threadId: string,
): Promise<ThreadDocumentsView> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents`,
    schema: ThreadDocumentsViewSchema,
  });
}

async function getThreadDocument(
  threadId: string,
  documentId: number,
): Promise<Document> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${documentId}`,
    schema: DocumentSchema,
  });
}

/**
 * The user's text as a new version (document-coediting Flow 1); 409 DOCUMENT_VERSION_CONFLICT when the current
 * version is no longer `expectedVersion`. Answers the whole document.
 */
async function saveThreadDocument(
  threadId: string,
  documentId: number,
  body: SaveDocumentBody,
): Promise<Document> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}`,
    method: 'PUT',
    body,
    schema: DocumentSchema,
  });
}

/** The document's versions, newest first, without texts (document-coediting Flow 4). */
async function getThreadDocumentVersions(
  threadId: string,
  documentId: number,
): Promise<DocumentVersionsView> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}/versions`,
    schema: DocumentVersionsViewSchema,
  });
}

/** One version of the document with its text (document-coediting Flow 4). */
async function getThreadDocumentVersion(
  threadId: string,
  documentId: number,
  version: number,
): Promise<DocumentVersion> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(version)}`,
    schema: DocumentVersionSchema,
  });
}

/**
 * Brings back the text of `version` as a new version (document-coediting Flow 4); 409 DOCUMENT_VERSION_CONFLICT when
 * the current version is no longer `expectedVersion`. Answers the whole document.
 */
async function revertThreadDocument(
  threadId: string,
  documentId: number,
  body: RevertDocumentBody,
): Promise<Document> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}/revert`,
    method: 'POST',
    body,
    schema: DocumentSchema,
  });
}

/**
 * Makes the pending proposal's text a new version `accepted` (document-coediting Flow 3); 404 PROPOSAL_NOT_FOUND when
 * there is no proposal, 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer `expectedVersion`.
 */
async function acceptThreadDocumentProposal(
  threadId: string,
  documentId: number,
  body: AcceptProposalBody,
): Promise<Document> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}/proposal/accept`,
    method: 'POST',
    body,
    schema: DocumentSchema,
  });
}

/** Removes the pending proposal, the saved text stays (document-coediting FR-03); 404 PROPOSAL_NOT_FOUND when gone. */
async function rejectThreadDocumentProposal(
  threadId: string,
  documentId: number,
): Promise<Document> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents/${encodeURIComponent(documentId)}/proposal/reject`,
    method: 'POST',
    schema: DocumentSchema,
  });
}

/** What a conversation's message carries besides its text: its tools, files and mentions, and the first message's choice. */
type ThreadMessageFields = Omit<SendThreadMessageRequest, 'text' | 'sendKey'>;

/**
 * 202: the message is queued; `messageId` is null for the conversation's first message and for a repeat of
 * `sendKey`. Only the fields set in `fields` are sent (turn-context KD-1: without a choice the server picks the model).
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

/** 204: the pair is no longer allowed to the conversation, also when it was not. 404 `THREAD_NOT_FOUND`. */
async function revokeTool(threadId: string, pair: ToolPair): Promise<void> {
  await apiRequest({
    path: `${threadRoute(threadId)}/granted-tools/revoke`,
    method: 'POST',
    body: pair,
  });
}

/** 200: the model and level of the conversation's next turn (turn-context Flow 1); 409 `MODEL_REFUSED` carries `reason`. */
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

/** 202 without a body: the root's failed turn runs again (turn-context Flow 3); 409 `RETRY_NOT_AVAILABLE`, 404 `THREAD_NOT_FOUND`. */
async function retryThread(threadId: string): Promise<void> {
  await apiRequest({ path: `${threadRoute(threadId)}/retry`, method: 'POST' });
}

/** 202 without a body: the root compacts its history (context-compaction Flow 4); 409 `COMPACT_NOT_AVAILABLE`, 404 `THREAD_NOT_FOUND`. */
async function compactThread(threadId: string): Promise<void> {
  await apiRequest({
    path: `${threadRoute(threadId)}/compact`,
    method: 'POST',
  });
}

async function interruptThread(threadId: string): Promise<InterruptResponse> {
  return apiRequest({
    path: `${threadRoute(threadId)}/interrupt`,
    method: 'POST',
    schema: InterruptResponseSchema,
  });
}

async function listAgents(cursor?: string): Promise<AgentListPage> {
  const query =
    cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  return apiRequest({
    path: `/api/agents${query}`,
    schema: AgentListPageSchema,
  });
}

async function getAwaitingCount(): Promise<AwaitingCount> {
  return apiRequest({
    path: '/api/agents/awaiting',
    schema: AwaitingCountSchema,
  });
}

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
): Promise<SendMessageResponse> {
  const body: SendMessageRequest = { text, sendKey };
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

/** `args` are the tool's full arguments when the brief or call was edited. */
async function decide(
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

/** The address of a conversation file: its download, and the `<img>` preview of an image (conversation-files KD-4). */
export const threadFileUrl = (threadId: string, fileId: string): string =>
  `${threadRoute(threadId)}/files/${encodeURIComponent(fileId)}`;

/** The conversation's files, newest first (conversation-files KD-6): attachments and the files its agents saved. */
async function listThreadFiles(threadId: string): Promise<ThreadFilesResponse> {
  return apiRequest({
    path: `${threadRoute(threadId)}/files`,
    schema: ThreadFilesResponseSchema,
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

/** The file's bytes, saved by the browser under the file's name; 404 `THREAD_NOT_FOUND` or `FILE_NOT_FOUND` when gone. */
function downloadThreadFile(
  threadId: string,
  file: FileSummary,
): Promise<void> {
  return downloadFile({
    path: threadFileUrl(threadId, file.id),
    name: file.name,
  });
}

/** The bytes of a file's text the panel shows (file-preview AC-04.2): 200 KB. */
export const TEXT_PREVIEW_BYTES = 204_800;

/**
 * The text of a file's first `TEXT_PREVIEW_BYTES` (file-preview KD-3): the rest is not transferred. A character cut by
 * the limit is left out rather than shown as a replacement mark.
 */
async function readThreadFileText(
  threadId: string,
  fileId: string,
): Promise<string> {
  const bytes = await readFileBytes({
    path: threadFileUrl(threadId, fileId),
    limit: TEXT_PREVIEW_BYTES,
  });
  // A streaming decode holds back an unfinished last character instead of replacing it.
  return new TextDecoder().decode(bytes, { stream: true });
}

/** A file's whole bytes (file-preview KD-2: a PDF for a new browser tab). */
function readThreadFile(
  threadId: string,
  fileId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return readFileBytes({ path: threadFileUrl(threadId, fileId) });
}

/**
 * The conversation's export file, saved by the browser under `name` (history-organisation KD-7): the API sends it
 * without a name. 422 `EXPORT_TOO_LARGE` carries the limit.
 */
function exportThread(threadId: string, name: string): Promise<void> {
  return downloadFile({ path: `${threadRoute(threadId)}/export`, name });
}

/**
 * A new conversation from an export file (history-organisation Flow 4): the file and the title mark `titleSuffix` as
 * `multipart/form-data` parts. 400 `IMPORT_INVALID`, 413 `FILE_TOO_LARGE` or `IMPORT_FILE_TOO_LARGE` refuse it.
 */
async function importThread(
  file: File,
  titleSuffix: string,
): Promise<ThreadSummary> {
  const body = new FormData();
  body.append('titleSuffix', titleSuffix);
  body.append('file', file);
  return apiRequest({
    path: '/api/threads/import',
    method: 'POST',
    body,
    schema: ThreadSummarySchema,
  });
}

async function getSpend(): Promise<SpendResponse> {
  return apiRequest({ path: '/api/spend', schema: SpendResponseSchema });
}

export const threadsApiClient = {
  listThreads,
  searchConversations,
  mentionOptions,
  listPrompts,
  starMessage,
  unstarMessage,
  getThread,
  createThread,
  renameThread,
  deleteThread,
  forkThread,
  exportThread,
  importThread,
  markSeen,
  markAllSeen,
  markUnread,
  regenerateTitle,
  setNotificationLevel,
  placeThread,
  setThreadArchived,
  listArchive,
  createSection,
  renameSection,
  deleteSection,
  orderSections,
  getThreadForks,
  getConversation,
  getThreadAgents,
  getThreadDocuments,
  listThreadFiles,
  getThreadOutline,
  getThreadDocument,
  saveThreadDocument,
  getThreadDocumentVersions,
  getThreadDocumentVersion,
  revertThreadDocument,
  acceptThreadDocumentProposal,
  rejectThreadDocumentProposal,
  sendThreadMessage,
  delayMessage,
  sendDelayed,
  deleteDelayed,
  revokeTool,
  setThreadModel,
  retryThread,
  compactThread,
  interruptThread,
  listAgents,
  getAwaitingCount,
  getAgentPage,
  getInherited,
  getRun,
  getAgentTasks,
  sendAgentMessage,
  interruptAgent,
  stopAgent,
  restartAgent,
  decide,
  downloadThreadFile,
  readThreadFileText,
  readThreadFile,
  getSpend,
};

export type ThreadsApiClient = typeof threadsApiClient;
