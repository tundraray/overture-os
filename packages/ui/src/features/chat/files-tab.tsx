'use client';

import type { ThreadFilesResponse } from '@overture-os/contracts';

import { ConversationFiles } from '../../elements';
import { useResource, type Resource } from '../../lib';
import { useReloadOnThreadChange, useShellServices } from '../../lib/shell';

import { FileListRow } from './conversation-file';

const NO_FILES: ThreadFilesResponse = { files: [] };

/**
 * The conversation's files, read again on its live changes, so a file an agent saves while
 * the view is open stands first; a null `threadId` reads as none, without a request.
 */
export function useThreadFiles(
  threadId: string | null,
): Resource<ThreadFilesResponse> {
  const { apiClient } = useShellServices();

  const files = useResource(
    () =>
      threadId === null
        ? Promise.resolve(NO_FILES)
        : apiClient.listThreadFiles(threadId),
    threadId ?? '',
    'files',
  );

  useReloadOnThreadChange(threadId, files.reload);
  return files;
}

/** The conversation's list is read and lacks the file: it was deleted since. */
export function isFileGone(
  files: ThreadFilesResponse | undefined,
  fileId: string,
): boolean {
  return files?.files.every((one) => one.id !== fileId) === true;
}

export function FilesTab({ threadId }: { threadId: string | null }) {
  return (
    <ConversationFiles
      files={useThreadFiles(threadId)}
      renderRow={(file, info) =>
        threadId !== null && (
          <FileListRow file={file} threadId={threadId} info={info} />
        )
      }
    />
  );
}
