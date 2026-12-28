import {
  fileContentUrl,
  historyQuery,
  threadExportPath,
  threadImport,
  threadRoute,
} from '@overture-os/client';
import { z } from 'zod';
import {
  AgentPageViewSchema,
  AgentTasksViewSchema,
  AwaitingCountSchema,
  DeepAgentRunViewSchema,
  DocumentSchema,
  DocumentVersionSchema,
  DocumentVersionsViewSchema,
  type DocumentVersion,
  type DocumentVersionsView,
  type AcceptProposalBody,
  type RejectProposalBody,
  type RevertDocumentBody,
  type SaveDocumentBody,
  InheritedHistorySchema,
  InterruptResponseSchema,
  RestartResponseSchema,
  SendMessageResponseSchema,
  SpendResponseSchema,
  StopResponseSchema,
  ThreadDocumentsViewSchema,
  ThreadFilesResponseSchema,
  type AgentPageView,
  type AgentTasksView,
  type AwaitingCount,
  type DeepAgentRunView,
  type Document,
  type HistoryQuery,
  type InheritedHistory,
  type InterruptResponse,
  type RestartResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type SpendResponse,
  type StopResponse,
  type ThreadDocumentsView,
  type ThreadFilesResponse,
  type ThreadSummary,
  type ToolPair,
  type FileSummary,
} from '@overture-os/contracts';
import {
  apiRequest,
  downloadFile,
  readFileBytes,
  threadOperations,
} from '@/lib/api/api-request';

const agentRoute = (agentId: string): string =>
  `/api/agents/${encodeURIComponent(agentId)}`;

async function getThreadDocuments(
  threadId: string,
): Promise<ThreadDocumentsView> {
  return apiRequest({
    path: `${threadRoute(threadId)}/documents`,
    schema: ThreadDocumentsViewSchema,
  });
}

const documentRoute = (documentId: number): string =>
  `/api/documents/${encodeURIComponent(documentId)}`;

/** A document the viewer may edit: its owner's, or one opened to him for editing. */
const EditableDocumentSchema = z.discriminatedUnion('access', [
  DocumentSchema.options[1],
  DocumentSchema.options[2],
]);
export type EditableDocument = z.infer<typeof EditableDocumentSchema>;

async function getDocument(documentId: number): Promise<Document> {
  return apiRequest({
    path: documentRoute(documentId),
    schema: DocumentSchema,
  });
}

/**
 * The user's text as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer
 * `expectedVersion`. With `expectedProposalAt` the save also removes the proposal of that time, 409 PROPOSAL_CHANGED
 * when it is another one now.
 */
async function saveDocument(
  documentId: number,
  body: SaveDocumentBody,
): Promise<EditableDocument> {
  return apiRequest({
    path: documentRoute(documentId),
    method: 'PUT',
    body,
    schema: EditableDocumentSchema,
  });
}

/** The document's versions, newest first, without texts. */
async function getDocumentVersions(
  documentId: number,
): Promise<DocumentVersionsView> {
  return apiRequest({
    path: `${documentRoute(documentId)}/versions`,
    schema: DocumentVersionsViewSchema,
  });
}

/** One version of the document with its text. */
async function getDocumentVersion(
  documentId: number,
  version: number,
): Promise<DocumentVersion> {
  return apiRequest({
    path: `${documentRoute(documentId)}/versions/${encodeURIComponent(version)}`,
    schema: DocumentVersionSchema,
  });
}

/**
 * Brings back the text of `version` as a new version; 409 DOCUMENT_VERSION_CONFLICT when the current version is no
 * longer `expectedVersion`.
 */
async function revertDocument(
  documentId: number,
  body: RevertDocumentBody,
): Promise<EditableDocument> {
  return apiRequest({
    path: `${documentRoute(documentId)}/revert`,
    method: 'POST',
    body,
    schema: EditableDocumentSchema,
  });
}

/**
 * Makes the proposal the user saw a new version; 404 PROPOSAL_NOT_FOUND when there is none, 409 PROPOSAL_CHANGED when
 * it is another one now, 409 DOCUMENT_VERSION_CONFLICT when the current version is no longer `expectedVersion`.
 */
async function acceptDocumentProposal(
  documentId: number,
  body: AcceptProposalBody,
): Promise<EditableDocument> {
  return apiRequest({
    path: `${documentRoute(documentId)}/proposal/accept`,
    method: 'POST',
    body,
    schema: EditableDocumentSchema,
  });
}

/** Removes the proposal the user saw, the saved text stays; 404 PROPOSAL_NOT_FOUND, 409 PROPOSAL_CHANGED. */
async function rejectDocumentProposal(
  documentId: number,
  body: RejectProposalBody,
): Promise<EditableDocument> {
  return apiRequest({
    path: `${documentRoute(documentId)}/proposal/reject`,
    method: 'POST',
    body,
    schema: EditableDocumentSchema,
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

/** The conversation's files, newest first (conversation-files KD-6): attachments and the files its agents saved. */
async function listThreadFiles(threadId: string): Promise<ThreadFilesResponse> {
  return apiRequest({
    path: `${threadRoute(threadId)}/files`,
    schema: ThreadFilesResponseSchema,
  });
}

/** The file's bytes, saved by the browser under the file's name; 404 `FILE_NOT_FOUND` when gone. */
function saveFile({
  id,
  name,
}: Pick<FileSummary, 'id' | 'name'>): Promise<void> {
  return downloadFile({ path: fileContentUrl(id), name });
}

/** The bytes of a file's text the panel shows (file-preview AC-04.2): 200 KB. */
export const TEXT_PREVIEW_BYTES = 204_800;

/**
 * The text of a file's first `TEXT_PREVIEW_BYTES` (file-preview KD-3): the rest is not transferred. A character cut by
 * the limit is left out rather than shown as a replacement mark.
 */
async function readFileText(fileId: string): Promise<string> {
  const bytes = await readFileBytes({
    path: fileContentUrl(fileId),
    limit: TEXT_PREVIEW_BYTES,
  });
  // A streaming decode holds back an unfinished last character instead of replacing it.
  return new TextDecoder().decode(bytes, { stream: true });
}

/** A file's whole bytes (file-preview KD-2: a PDF for a new browser tab). */
function readFile(fileId: string): Promise<Uint8Array<ArrayBuffer>> {
  return readFileBytes({ path: fileContentUrl(fileId) });
}

/**
 * The conversation's export file, saved by the browser under `name` (history-organisation KD-7): the API sends it
 * without a name. 422 `EXPORT_TOO_LARGE` carries the limit.
 */
function exportThread(threadId: string, name: string): Promise<void> {
  return downloadFile({ path: threadExportPath(threadId), name });
}

/**
 * A new conversation from an export file (history-organisation Flow 4): the file and the title mark `titleSuffix` as
 * `multipart/form-data` parts. 400 `IMPORT_INVALID`, 413 `FILE_TOO_LARGE` or `IMPORT_FILE_TOO_LARGE` refuse it.
 */
async function importThread(
  file: File,
  titleSuffix: string,
): Promise<ThreadSummary> {
  return apiRequest(threadImport(file, titleSuffix));
}

async function getSpend(): Promise<SpendResponse> {
  return apiRequest({ path: '/api/spend', schema: SpendResponseSchema });
}

export const threadsApiClient = {
  ...threadOperations,
  exportThread,
  importThread,
  getThreadDocuments,
  listThreadFiles,
  getDocument,
  saveDocument,
  getDocumentVersions,
  getDocumentVersion,
  revertDocument,
  acceptDocumentProposal,
  rejectDocumentProposal,
  revokeTool,
  getAwaitingCount,
  getAgentPage,
  getInherited,
  getRun,
  getAgentTasks,
  sendAgentMessage,
  interruptAgent,
  stopAgent,
  restartAgent,
  saveFile,
  readFileText,
  readFile,
  getSpend,
};

export type ThreadsApiClient = typeof threadsApiClient;
