'use client';

import { useId } from 'react';
import {
  DownloadIcon,
  Hand,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type { FileSummary } from '@overture-os/contracts';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { FileName } from '@/features/chat/conversation-file';
import { useFileDownload } from '@/features/chat/open-file';
import { useShellServices } from '@/features/shell/shell-actions';
import { WORKSPACE_ID } from '@/features/shell/workspace/workspace-panel';
import { cn } from '@/lib/utils';

/**
 * compact-card.md, States: the work is going on, the item is gone, a document's proposal waits for the employee, a
 * document stayed in the source conversation.
 */
export type CompactCardState =
  'default' | 'working' | 'gone' | 'proposal' | 'inBranch';

/** «Открыть» of a compact card: gets the button and the name the card shows, which the tab keeps for its pill (KD-4). */
export type OpenCard = ((button: HTMLElement, name: string) => void) | null;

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
}: CompactCardProps) {
  const t = useTranslations('chat.compactCard');
  const tFiles = useTranslations('chat.files');
  const { panel } = useShellServices();
  const panelOpen = useStore(panel, (s) => s.open);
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
              'min-w-0 flex-1 truncate text-sm font-medium',
              muted ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {name}
          </span>
        ) : (
          // A file's name is cut in the middle, so its extension shows (compact-card.md, «Файл»).
          <span title={name} className="flex min-w-0 flex-1 font-medium">
            <FileName name={name} />
          </span>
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
              panelOpen && (download === undefined || opensInPanel === true)
                ? WORKSPACE_ID
                : undefined
            }
            onClick={(event) => onOpen(event.currentTarget, name)}
          >
            {t('open')}
          </Button>
        )}
      </div>
      <p
        id={lineId}
        title={line ?? undefined}
        className="text-muted-foreground flex min-h-[18px] min-w-0 items-center gap-1 ps-6 text-xs"
      >
        {state === 'working' && (
          <LoaderCircle
            aria-hidden
            className="size-3.5 shrink-0 animate-spin"
          />
        )}
        {state === 'proposal' && (
          <Hand aria-hidden className="text-approval size-3.5 shrink-0" />
        )}
        <span
          className={cn('min-w-0 truncate', state === 'working' && 'shimmer')}
        >
          {line}
        </span>
      </p>
    </div>
  );
}
