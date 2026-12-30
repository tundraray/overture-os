'use client';

import type { ThreadFilesResponse } from '@overture-os/contracts';

import { ConversationFiles } from '../../conversation-files';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReloadOnThreadChange } from '../../lib/shell/use-reload-on-thread-change';
import { useResource, type Resource } from '../../use-resource';

import { FileListRow } from './conversation-file';

const NO_FILES: ThreadFilesResponse = { files: [] };

/**
 * The conversation's files (conversation-files KD-6), read again on its live changes, so a file an agent saves while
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
