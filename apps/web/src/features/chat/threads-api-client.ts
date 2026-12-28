import {
  fileContentUrl,
  decodeFilePreview,
  TEXT_PREVIEW_BYTES,
  threadExportPath,
  threadImport,
} from '@overture-os/client';
import {
  AwaitingCountSchema,
  SpendResponseSchema,
  type AwaitingCount,
  type SpendResponse,
  type ThreadSummary,
  type FileSummary,
} from '@overture-os/contracts';
import {
  apiRequest,
  downloadFile,
  readFileBytes,
  threadOperations,
} from '@/lib/api/api-request';

async function getAwaitingCount(): Promise<AwaitingCount> {
  return apiRequest({
    path: '/api/agents/awaiting',
    schema: AwaitingCountSchema,
  });
}

/** The file's bytes, saved by the browser under the file's name; 404 `FILE_NOT_FOUND` when gone. */
function saveFile({
  id,
  name,
}: Pick<FileSummary, 'id' | 'name'>): Promise<void> {
  return downloadFile({ path: fileContentUrl(id), name });
}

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
  return decodeFilePreview(bytes);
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
  getAwaitingCount,
  saveFile,
  readFileText,
  readFile,
  getSpend,
};

export type ThreadsApiClient = typeof threadsApiClient;
