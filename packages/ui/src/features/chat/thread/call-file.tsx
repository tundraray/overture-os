'use client';

import type { FC } from 'react';

import { feedThreadIdOf } from '@overture-os/client';
import type { FileSummary } from '@overture-os/contracts';

import { FeedImage } from '../feed-image';
import { useFeedSelector } from '../feed/feed-context';
import { FileCompact } from '../file-compact';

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
