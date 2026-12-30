'use client';

import { DownloadIcon } from 'lucide-react';
import { useState, type DragEvent, type FC, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { useLogger } from '../../../app-platform';
import { focusShellTarget } from '../../../focus';
import { useComposerFocusTarget } from '../../../lib/shell/beside-tab';
import { useShellServices } from '../../../lib/shell/shell-services';

import type { AttachAction } from './composer-file-row';

/** Only files show the zone: dragged text, links and page elements do not (drop-zone.md, Hidden). */
const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer.types.includes('Files');

/**
 * The drop zone over the conversation column — the feed and the composer, not the right panel (drop-zone.md;
 * conversation-files CF-03). It shows while files are dragged over the column and takes them when they are dropped;
 * the dropped files become tiles and focus goes to the message field. It is hidden from screen readers: «Attach
 * files» does the same from the keyboard. Without `attach` the column takes no files and draws no zone.
 */
export const FileDropZone: FC<{
  attach: AttachAction | null;
  children: ReactNode;
}> = ({ attach, children }) => {
  const t = useTranslations('chat.composer.files');
  const { currentUser } = useShellServices();
  const maxFileMb = useStore(currentUser, (state) => state.user?.maxFileMb);
  const [shown, setShown] = useState(false);
  const field = useComposerFocusTarget();
  const logger = useLogger();
  const accepting = attach !== null;

  return (
    <div
      className="relative h-full"
      onDragEnter={(event) => {
        if (accepting && carriesFiles(event)) setShown(true);
      }}
    >
      {children}
      {accepting && shown && (
        // The layer takes the whole column so leaving it is leaving the column; its contents ignore the pointer.
        <div
          aria-hidden
          className="animate-in fade-in absolute inset-0 z-30 p-2 duration-(--duration-fast) ease-out motion-reduce:animate-none"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={() => setShown(false)}
          onDrop={(event) => {
            event.preventDefault();
            setShown(false);
            attach(Array.from(event.dataTransfer.files));
            focusShellTarget(field, logger);
          }}
        >
          <div className="border-primary bg-surface-scrim pointer-events-none flex size-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed">
            <DownloadIcon className="text-foreground size-6" />
            <p className="text-foreground text-ui font-medium">{t('drop')}</p>
            {maxFileMb !== undefined && (
              <p className="text-muted-foreground text-caption">
                {t('dropHint', { max: maxFileMb })}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
