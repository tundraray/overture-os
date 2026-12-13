'use client';

import type { FC } from 'react';
import type { FileSummary } from '@overture-os/contracts';
import { FileCompact } from '@/features/chat/file-compact';
import { FeedImage } from '@/features/chat/feed-image';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedThreadIdOf } from '@/features/chat/feed/to-feed';

/**
 * A file a call gave (conversation-file.md): a picture through the Image element at the conversation file's address, at
 * the given size; any other file the compact card «Файл».
 */
export const CallFile: FC<{
  file: FileSummary;
  size: 'large' | 'small';
}> = ({ file, size }) => {
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  return file.kind === 'image' && threadId !== null ? (
    <FeedImage file={file} threadId={threadId} size={size} />
  ) : (
    <FileCompact file={file} />
  );
};
