'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadFile, ThreadFilesResponse } from '@overture-os/contracts';
import { useReloadOnChange } from '@/features/chat/cards/session-task-list';
import { FileListRow } from '@/features/chat/conversation-file';
import { useShellServices } from '@/features/shell/shell-actions';
import { TabError, TabLoading } from '@/features/shell/workspace/tab-state';
import { useResource, type Resource } from '@/hooks/use-resource';
import { formatFileSize, formatListTime } from '@/i18n/formats';

const NO_FILES: ThreadFilesResponse = { files: [] };

/**
 * The conversation's files (conversation-files KD-6), read again on its live changes, so a file an agent saves while
 * the view is open stands first; a null `threadId` reads as none, without a request.
 */
function useThreadFiles(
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

/**
 * The view «Files» of the conversation (conversation-files CF-08, Screen 3): every file of the conversation, newest
 * first, each row downloading its file; loading, empty and error states. After "Try again" the focus goes to the first
 * row or to the empty state's line (UXRD, Accessibility).
 */
export function FilesTab({ threadId }: { threadId: string | null }) {
  const t = useTranslations('chat.files.list');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const files = useThreadFiles(threadId);
  const [retried, setRetried] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const read = files.data;

  useEffect(() => {
    if (!retried || read === undefined) return;
    (listRef.current?.querySelector('a') ?? emptyRef.current)?.focus();
    // The focus moves once per "Try again".
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRetried(false);
  }, [retried, read]);

  if (files.status === 'loading' && read === undefined)
    return <TabLoading label={t('loading')} />;
  if (read === undefined)
    return (
      <TabError
        text={t('loadError')}
        onRetry={() => {
          setRetried(true);
          files.reload();
        }}
      />
    );
  // Without a conversation there is nothing to read: the list is empty.
  if (read.files.length === 0 || threadId === null)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
        <FolderOpen aria-hidden className="text-muted-foreground size-6" />
        <p
          ref={emptyRef}
          tabIndex={-1}
          className="text-foreground text-sm leading-5"
        >
          {t('empty')}
        </p>
        <p className="text-muted-foreground max-w-80 text-xs leading-4">
          {t('emptyHint')}
        </p>
      </div>
    );

  const who = ({ addedBy }: ThreadFile): string =>
    addedBy === null ? t('you') : addedBy.chat ? t('chat') : addedBy.name;
  return (
    <ul
      ref={listRef}
      role="list"
      aria-label={t('name')}
      className="flex flex-col"
    >
      {read.files.map((file) => (
        <li key={file.id}>
          <FileListRow
            file={file}
            threadId={threadId}
            info={t('row', {
              size: formatFileSize(tFormats, file.size),
              who: who(file),
              time: formatListTime(format, file.createdAt),
            })}
          />
        </li>
      ))}
    </ul>
  );
}
