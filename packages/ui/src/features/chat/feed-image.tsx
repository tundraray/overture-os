'use client';

import { useRef, useState, type FC } from 'react';
import { useTranslations } from 'use-intl';
import type { FileSummary } from '@overture-os/contracts';
import { fileContentUrl } from '@overture-os/client';
import { FileName, MessageAttachments } from '../../conversation-file';
import { FileOpenTarget } from './conversation-file';
import { useThreadFiles } from './files-tab';
import { useFileDownload } from './open-file';
import { formatFileSize } from '../../formats';
import { cn } from '../../utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../tooltip';
import { ImageRoot, ImagePreview, ImageFilename } from '../../image';
import { EnlargedImage } from '../../enlarged-image';

const SIZE_CLASS = {
  large: 'max-w-[min(100%,384px)]',
  small: 'max-w-60 max-[480px]:max-w-50',
} as const;

const IMAGE_CLASS = {
  large: 'max-h-96',
  small: 'max-h-40',
} as const;

/** A conversation's picture in the feed; a press enlarges it, and a deleted file says so in its place. */
export function FeedImage({
  file,
  threadId,
  size,
}: {
  file: FileSummary;
  threadId: string;
  size: keyof typeof SIZE_CLASS;
}) {
  const download = useFileDownload();
  const [failed, setFailed] = useState(false);
  const files = useThreadFiles(failed ? threadId : null);
  const deleted =
    failed && files.data?.files.every((one) => one.id !== file.id);
  const src = fileContentUrl(file.id);
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const [enlarged, setEnlarged] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const name = (
    <ImageFilename aria-hidden className="w-full">
      <FileName
        name={file.name}
        className="text-muted-foreground text-caption"
      />
    </ImageFilename>
  );
  if (deleted)
    return (
      <div
        role="group"
        aria-label={file.name}
        className={cn('flex w-full flex-col gap-1', SIZE_CLASS[size])}
      >
        <p className="text-muted-foreground flex h-12 items-center justify-center rounded-lg border text-caption">
          {t('tab.imageDeleted')}
        </p>
        {name}
      </div>
    );
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                ref={opener}
                type="button"
                data-slot="feed-image"
                aria-label={t('tab.enlargeLabel', { name: file.name })}
                onClick={() => setEnlarged(true)}
                className={cn(
                  'focus-visible:ring-ring flex min-w-0 cursor-zoom-in flex-col items-start gap-1 rounded-lg text-start outline-none focus-visible:ring-2',
                  SIZE_CLASS[size],
                )}
              />
            }
          >
            <ImageRoot className="max-w-full">
              <ImagePreview
                src={src}
                onError={() => setFailed(true)}
                errorLabel={t('tab.imageFailed')}
                containerClassName="w-full"
                className={IMAGE_CLASS[size]}
              />
            </ImageRoot>
            {name}
          </TooltipTrigger>
          <TooltipContent side="top">
            {t('tooltip', {
              name: file.name,
              size: formatFileSize(tFormats, file.size),
            })}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <EnlargedImage
        open={enlarged}
        onOpenChange={setEnlarged}
        name={file.name}
        src={src}
        opener={() => opener.current}
        onDownload={() => download(file)}
      />
    </>
  );
}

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
