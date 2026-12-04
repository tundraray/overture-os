'use client';

import { type MouseEvent } from 'react';
import { MoreHorizontalIcon, Trash2Icon } from 'lucide-react';
import type { MarkedText } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import { ShellLink } from '@/components/shell-link';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatListTime } from '@/i18n/formats';
import { threadPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { MarkedTextView } from '@/features/search/search-result';
import { ExportThreadItem } from '@/features/shell/history/export-thread';
import { CopyThreadLinkItem } from '@/features/shell/history/thread-history-item';
import { MENU_ROW } from '@/features/shell/notifications/thread-notifications-menu';

/** Holds the conversation id on a row: the screen finds a row's link by it after a restore or a deletion. */
export const ARCHIVE_ROW_ATTRIBUTE = 'data-archive-row';

/** Marks a row's link: ↑/↓ on a link move to the neighbouring row's link (archive-row.md, Accessibility). */
export const ARCHIVE_LINK_ATTRIBUTE = 'data-archive-link';

/** Where a search found the conversation: the variant «Найдено» (archive-row.md). */
export type ArchiveRowFound = { where: string; snippet: MarkedText };

export type ArchiveRowProps = {
  threadId: string;
  title: string | null;
  /** When the conversation was archived: the row's date. */
  archivedAt: string;
  now: Date;
  found: ArchiveRowFound | null;
  /** The row collapses: "Restore" or a deletion is under way. */
  leaving: boolean;
  /** A click or Enter on the link, before the navigation. */
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
  onRestore: () => void;
  onRequestDelete: () => void;
};

/**
 * One archived conversation on the archive screen (archive-row.md): the title and the date it was archived, the
 * found place under them while searching, "Restore" and the row's menu, both always shown. The row collapses in
 * 150 ms while it leaves (instantly under reduced motion).
 */
export function ArchiveRow({
  threadId,
  title,
  archivedAt,
  now,
  found,
  leaving,
  onOpen,
  onRestore,
  onRequestDelete,
}: ArchiveRowProps) {
  const t = useTranslations('shell');
  const format = useFormatter();
  const label = title ?? t('thread.untitled');
  const date = formatListTime(format, archivedAt, now);
  const name =
    found === null
      ? t('archive.rowName', { title: label, date })
      : t('archive.foundRowName', {
          title: label,
          date,
          where: found.where,
          snippet: found.snippet.text,
        });
  const rowProps = { [ARCHIVE_ROW_ATTRIBUTE]: threadId };
  const linkProps = { [ARCHIVE_LINK_ATTRIBUTE]: '' };

  return (
    <li
      {...rowProps}
      inert={leaving}
      className={cn(
        'grid transition-[grid-template-rows] duration-(--duration-fast) motion-reduce:transition-none',
        leaving ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex min-h-10 items-center gap-1 rounded-md pr-2 hover:bg-state-hover touch:min-h-12">
          <ShellLink
            {...linkProps}
            href={threadPath(threadId)}
            aria-label={name}
            onClick={onOpen}
            className="focus-inset flex min-w-0 flex-1 flex-col gap-0.5 self-stretch rounded-md px-2 py-2.5 text-foreground"
          >
            <span className="flex min-w-0 items-baseline gap-2 max-sm:flex-col max-sm:gap-0">
              <span className="w-full min-w-0 flex-1 truncate text-sm">
                {label}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {date}
              </span>
            </span>
            {found !== null && (
              <>
                <span className="truncate text-xs text-muted-foreground">
                  {found.where}
                </span>
                <span className="line-clamp-2 text-xs break-words text-muted-foreground">
                  <MarkedTextView {...found.snippet} />
                </span>
              </>
            )}
          </ShellLink>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 touch:h-9"
            aria-label={t('archive.restoreName', { title: label })}
            onClick={onRestore}
          >
            {t('archive.restore')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('archive.actions', { title: label })}
                  className="data-popup-open:bg-state-active"
                />
              }
            >
              <MoreHorizontalIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-45">
              <ExportThreadItem threadId={threadId} title={title} />
              <CopyThreadLinkItem threadId={threadId} />
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={onRequestDelete}
                className={MENU_ROW}
              >
                <Trash2Icon aria-hidden />
                {t('archive.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </li>
  );
}
