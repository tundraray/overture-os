'use client';

import { useState, type FC, type ComponentProps } from 'react';
import {
  FeedImage as ImageAttachment,
  MessageAttachments,
} from '@overture-os/ui';
import { fileContentUrl } from '@overture-os/client';
import type { FileSummary } from '@overture-os/contracts';
import { FileOpenTarget } from '@/features/chat/conversation-file';
import { useThreadFiles } from '@/features/chat/files-tab';
import { useFileDownload } from '@/features/chat/open-file';

export const FeedImage: FC<{
  file: FileSummary;
  threadId: string;
  size: ComponentProps<typeof ImageAttachment>['size'];
}> = ({ file, threadId, size }) => {
  const download = useFileDownload();
  const [failed, setFailed] = useState(false);
  const files = useThreadFiles(failed ? threadId : null);
  const deleted =
    failed && files.data?.files.every((one) => one.id !== file.id);
  return (
    <ImageAttachment
      file={file}
      size={size}
      src={fileContentUrl(file.id)}
      download={download}
      onError={() => setFailed(true)}
      error={deleted ? 'imageDeleted' : undefined}
    />
  );
};

/** The files of a sent message or a subagent's task, wrapping, at the edge of the bubble (CF-06): pictures «Малая». */
export const MessageFiles: FC<{
  files: readonly FileSummary[];
  threadId: string;
}> = ({ files, threadId }) => (
  <MessageAttachments
    files={files}
    renderImage={(file) => (
      <FeedImage file={file} threadId={threadId} size="small" />
    )}
    renderFile={(file, props) => (
      <FileOpenTarget {...props} file={file} threadId={threadId} />
    )}
  />
);
