'use client';

import { useRef, useState, type FC } from 'react';
import { useTranslations } from 'next-intl';
import type { FileSummary } from '@overture-os/contracts';
import {
  ImageFilename,
  ImagePreview,
  ImageRoot,
} from '@/components/assistant-ui/elements/image';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { FileName, MessageFileTile } from '@/features/chat/conversation-file';
import { EnlargedImage } from '@/features/chat/enlarged-image';
import { useThreadFiles } from '@/features/chat/files-tab';
import { useFileDownload } from '@/features/chat/open-file';
import { fileContentUrl } from '@/features/chat/threads-api-client';
import { formatFileSize } from '@/i18n/formats';
import { cn } from '@/lib/utils';

/** The bounding box of a picture in the feed (conversation-file.md, Variants & Sizes): «Крупная» after a `save_file` call, «Малая» on a message and in a call's details. */
const SIZE_CLASS = {
  large: 'max-w-[min(100%,384px)]',
  small: 'max-w-60 max-[480px]:max-w-50',
} as const;

const IMAGE_CLASS = {
  large: 'max-h-96',
  small: 'max-h-40',
} as const;

/**
 * A picture in the feed (conversation-file.md, «Картинка в ленте»; chat-aui-model KD-5): the Image element's frame with
 * the picture and its name under it, one button that enlarges it on the whole window. A saved picture is
 * «Крупная» right after its call; a picture on a message or in a call's details is «Малая».
 */
export const FeedImage: FC<{
  file: FileSummary;
  threadId: string;
  size: keyof typeof SIZE_CLASS;
}> = ({ file, threadId, size }) => {
  const t = useTranslations('chat.files');
  const tFormats = useTranslations('formats');
  const download = useFileDownload();
  const [enlarged, setEnlarged] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const src = fileContentUrl(file.id);
  const [failed, setFailed] = useState(false);
  // A picture that did not load is looked up in the conversation's files: a deleted one is not there.
  const files = useThreadFiles(failed ? threadId : null);
  const name = (
    <ImageFilename aria-hidden className="w-full">
      <FileName
        name={file.name}
        className="text-muted-foreground text-caption"
      />
    </ImageFilename>
  );
  if (failed && files.data?.files.every((one) => one.id !== file.id) === true)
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
};

/** The files of a sent message or a subagent's task, wrapping, at the edge of the bubble (CF-06): pictures «Малая». */
export const MessageFiles: FC<{
  files: readonly FileSummary[];
  threadId: string;
}> = ({ files, threadId }) => (
  <div className="flex max-w-full flex-wrap items-start justify-end gap-2">
    {files.map((file) =>
      file.kind === 'image' ? (
        <FeedImage key={file.id} file={file} threadId={threadId} size="small" />
      ) : (
        <MessageFileTile key={file.id} file={file} threadId={threadId} />
      ),
    )}
  </div>
);
