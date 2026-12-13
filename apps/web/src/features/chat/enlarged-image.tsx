'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { DownloadIcon, ImageIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { FileName } from '@/features/chat/conversation-file';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Dialog, DialogPopup } from '@/components/ui/dialog';

/** The picture may grow up to twice its own size, never more, so it does not blur (conversation-file, part 13). */
const MAX_UPSCALE = 2;

type Natural = { width: number; height: number };

/**
 * A box no larger than the area and no larger than twice the picture; `object-fit: contain` fits the picture into it
 * whole, keeping its proportions.
 */
function fitStyle(natural: Natural | null): CSSProperties | undefined {
  if (natural === null) return undefined;
  return {
    width: `min(100%, ${natural.width * MAX_UPSCALE}px)`,
    height: `min(100%, ${natural.height * MAX_UPSCALE}px)`,
    objectFit: 'contain',
  };
}

/**
 * The enlarged picture of a file tab (chat-elements EL-14; conversation-file, «Увеличенная картинка»): a modal level
 * over the whole window, opaque, without a shadow, fading in and out. The top row holds the name, «Download» and
 * «Close»; focus opens on «Close» and Tab moves only between the two. Close, Esc and a press on the empty space around
 * the picture close it, and focus goes back to the button or picture that opened it.
 */
export function EnlargedImage({
  open,
  onOpenChange,
  name,
  src,
  opener,
  onDownload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  src: string;
  /** What opened the enlargement: focus returns there on close. */
  opener: () => HTMLElement | null;
  onDownload: () => void;
}) {
  const t = useTranslations('chat.files');
  const tCommon = useTranslations('common');
  const closeRef = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  const [natural, setNatural] = useState<Natural | null>(null);
  const close = (): void => onOpenChange(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPopup
          initialFocus={() => closeRef.current}
          finalFocus={opener}
          className="bg-background text-foreground fixed inset-0 z-50 flex flex-col outline-none duration-(--duration-normal) ease-out data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        >
          <div className="flex h-12 shrink-0 items-center gap-1 px-4">
            <DialogPrimitive.Title
              title={name}
              className="min-w-0 flex-1 text-ui font-medium"
            >
              <FileName name={name} />
            </DialogPrimitive.Title>
            <TooltipIconButton
              tooltip={t('card.download')}
              className="size-7"
              onClick={onDownload}
            >
              <DownloadIcon aria-hidden />
            </TooltipIconButton>
            <TooltipIconButton
              ref={closeRef}
              tooltip={tCommon('close')}
              className="size-7"
              onClick={close}
            >
              <XIcon aria-hidden />
            </TooltipIconButton>
          </div>
          {/* A press on the empty space around the picture closes it; the keyboard closes it with Esc or «Close». */}
          <div
            className="flex min-h-0 flex-1 items-center justify-center p-4"
            onClick={(event) => {
              if (event.target === event.currentTarget) close();
            }}
          >
            {failed ? (
              <p className="text-muted-foreground flex flex-col items-center gap-2 text-body">
                <ImageIcon aria-hidden className="size-6" />
                {t('tab.imageFailed')}
              </p>
            ) : (
              // The file's address on the API: next/image cannot fetch it with the session.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src}
                alt={name}
                onLoad={(event) =>
                  setNatural({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                }
                onError={() => setFailed(true)}
                style={fitStyle(natural)}
                className="max-h-full max-w-full"
              />
            )}
          </div>
        </DialogPopup>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}
