'use client';

import { useId, type ReactNode } from 'react';
import {
  CircleXIcon,
  DownloadIcon,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type { FileSummary } from '@overture-os/contracts';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FileName as FileNameSlot } from '@/components/assistant-ui/elements/file';
import { FileName } from '@/features/chat/conversation-file';
import { useFileDownload } from '@/features/chat/open-file';
import { useShellServices } from '@/lib/shell/shell-services';
import { WORKSPACE_ID } from '@/lib/shell/panel-store';
import { cn } from '@/lib/utils';

/**
 * compact-card.md, States: the work is going on, the item is gone, the item is being read (a skeleton in place of the
 * line), the item did not read (the line is the error).
 */
export type CompactCardState =
  'default' | 'working' | 'gone' | 'loading' | 'failed';

/** «Открыть» of a compact card: gets the button and the name the card shows, which the tab keeps for its pill (KD-4). */
export type OpenCard = ((button: HTMLElement, name: string) => void) | null;

/** The panel's id for `aria-controls` of a control that opens a tab: only while the panel is open. */
export function usePanelControls(): string | undefined {
  const { panel } = useShellServices();
  return useStore(panel, (s) => s.open) ? WORKSPACE_ID : undefined;
}

/** «Скачать» of a file card (conversation-files KD-5): the file and the conversation it downloads from. */
export type DownloadCard = { file: FileSummary; threadId: string };

/**
 * The card's actions: «Открыть» of an item with a tab; or «Скачать» of a file, alone, or as an icon before «Открыть»
 * of a file that opens (file-preview KD-5).
 */
type CardAction =
  | {
      /** «Открыть»: opens the item's tab; null — the card has no «Открыть» (in a branch). */
      onOpen: OpenCard;
      /** A kind's own name of «Открыть» (schedule-card.md, Accessibility); MC-6 otherwise. */
      openLabel?: string;
      download?: never;
      opensInPanel?: never;
    }
  | {
      download: DownloadCard;
      onOpen?: OpenCard;
      openLabel?: string;
      /** «Открыть» of the file opens a panel tab, not a new browser tab (file-preview MC-1). */
      opensInPanel?: boolean;
    };

export type CompactCardProps = {
  Icon: LucideIcon;
  name: string;
  /** The line about the item; null while it is not known yet. */
  line: string | null;
  state?: CompactCardState;
  /** Rows under the line: only the «Plan» kind's task rows (compact-card.md, parts 5 and 6). */
  children?: ReactNode;
} & CardAction;

/**
 * The compact card (compact-card.md; feed-widgets FW-04): the kind's icon, the item's name and one line about it, and
 * «Открыть», which opens the full view as a tab of the panel — or, for a file, «Скачать», which downloads it, as an icon
 * before «Открыть» when the file opens. Two lines, one height whatever the state.
 */
export function CompactCard({
  Icon,
  name,
  line,
  state = 'default',
  onOpen,
  openLabel,
  download,
  opensInPanel,
  children,
}: CompactCardProps) {
  const t = useTranslations('chat.compactCard');
  const tFiles = useTranslations('chat.files');
  const panelControls = usePanelControls();
  const downloadFile = useFileDownload();
  const lineId = useId();
  const muted = state === 'gone';
  const opens = onOpen !== undefined && onOpen !== null;
  return (
    <div
      role="group"
      aria-label={name}
      aria-describedby={line === null ? undefined : lineId}
      data-slot="compact-card"
      data-state={state}
      className="bg-card text-card-foreground flex w-full min-w-0 flex-col rounded-lg border px-3 py-2"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
        {download === undefined ? (
          <span
            title={name}
            className={cn(
              'min-w-0 flex-1 truncate text-ui font-medium',
              muted ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {name}
          </span>
        ) : (
          // A file's name is cut in the middle, so its extension shows (compact-card.md, «Файл»); the slot is the File
          // element's (chat-aui-model KD-7).
          <FileNameSlot title={name} className="flex font-medium">
            <FileName name={name} />
          </FileNameSlot>
        )}
        {download !== undefined && opens && (
          <TooltipIconButton
            tooltip={tFiles('card.download')}
            aria-label={tFiles('card.downloadLabel', { name })}
            variant="ghost"
            side="top"
            onClick={() => downloadFile(download.threadId, download.file)}
            className="text-muted-foreground hover:text-foreground size-7 shrink-0 p-0 touch:size-9"
          >
            <DownloadIcon aria-hidden className="size-3.5" />
          </TooltipIconButton>
        )}
        {download !== undefined && !opens && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 touch:h-9"
            aria-label={tFiles('card.downloadLabel', { name })}
            onClick={() => downloadFile(download.threadId, download.file)}
          >
            {tFiles('card.download')}
          </Button>
        )}
        {opens && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 touch:h-9"
            aria-label={openLabel ?? t('openLabel', { name })}
            aria-controls={
              download === undefined || opensInPanel === true
                ? panelControls
                : undefined
            }
            onClick={(event) => onOpen(event.currentTarget, name)}
          >
            {t('open')}
          </Button>
        )}
      </div>
      {/* A div, not a p: the loading state draws a Skeleton, a div. */}
      <div
        id={lineId}
        title={line ?? undefined}
        className="text-muted-foreground flex min-h-[18px] min-w-0 items-center gap-1 ps-6 text-caption"
      >
        {state === 'working' && (
          <LoaderCircle
            aria-hidden
            className="size-3.5 shrink-0 animate-spin"
          />
        )}
        {state === 'failed' && (
          <CircleXIcon
            aria-hidden
            className="text-destructive size-3.5 shrink-0"
          />
        )}
        {state === 'loading' ? (
          <Skeleton className="h-3 w-2/3" />
        ) : (
          <span
            className={cn('min-w-0 truncate', state === 'working' && 'shimmer')}
          >
            {line}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
