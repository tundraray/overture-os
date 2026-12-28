'use client';

import type { ThreadFilesResponse } from '@overture-os/contracts';
import { useReloadOnChange } from '@/components/session-task-list';
import { FileListRow } from '@/features/chat/conversation-file';
import { useShellServices } from '@/lib/shell/shell-services';
import { useResource, type Resource } from '@/hooks/use-resource';
import { ConversationFiles } from '@overture-os/ui';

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
  useReloadOnChange(threadId, files.reload);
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
