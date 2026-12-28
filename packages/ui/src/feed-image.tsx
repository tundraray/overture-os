'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import type { FileSummary } from '@overture-os/contracts';
import { FileName } from './conversation-file';
import { formatFileSize } from './formats';
import { cn } from './utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';
import { ImageRoot, ImagePreview, ImageFilename } from './image';
import { EnlargedImage } from './enlarged-image';

const SIZE_CLASS = {
  large: 'max-w-[min(100%,384px)]',
  small: 'max-w-60 max-[480px]:max-w-50',
} as const;

const IMAGE_CLASS = {
  large: 'max-h-96',
  small: 'max-h-40',
} as const;

export function FeedImage({
  file,
  size,
  src,
  download,
  error,
  onError,
  onOpen,
}: {
  file: FileSummary;
  size: keyof typeof SIZE_CLASS;
  src: string | undefined;
  download: (file: FileSummary) => void;
  error?: 'imageFailed' | 'imageDeleted';
  onError?: () => void;
  onOpen?: (opener: HTMLElement) => void;
}) {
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
  if (error)
    return (
      <div
        role="group"
        aria-label={file.name}
        className={cn('flex w-full flex-col gap-1', SIZE_CLASS[size])}
      >
        <p className="text-muted-foreground flex h-12 items-center justify-center rounded-lg border text-caption">
          {t(`tab.${error}`)}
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
                disabled={!src && !onOpen}
                aria-label={t(onOpen ? 'openInPanel' : 'tab.enlargeLabel', {
                  name: file.name,
                })}
                onClick={(event) =>
                  onOpen ? onOpen(event.currentTarget) : setEnlarged(true)
                }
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
                onError={onError}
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
      {src && (
        <EnlargedImage
          open={enlarged}
          onOpenChange={setEnlarged}
          name={file.name}
          src={src}
          opener={() => opener.current}
          onDownload={() => download(file)}
        />
      )}
    </>
  );
}
