'use client';

import { MoreHorizontalIcon } from 'lucide-react';
import { useRef, type MouseEvent } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import {
  threadPath,
  type ConversationMatch,
  type ThreadSummary,
} from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { focusShellTarget } from '../../focus';
import { formatListTime } from '../../formats';
import { useCopyThreadLink } from '../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../lib/shell/use-export-thread';
import { MarkedTextView } from '../../marked-text';
import { useProjectOfMatch, useWhere } from '../../search-result';
import { ShellLink } from '../../shell-link';
import {
  CopyThreadLinkItem,
  DeleteThreadItem,
  ExportThreadItem,
} from '../../thread-menu-items';
import { isFinePointer } from '../../use-media-query';
import { cn } from '../../utils';

/** Holds the conversation id on a row: the screen finds a row's link by it after a restore or a deletion. */
export const ARCHIVE_ROW_ATTRIBUTE = 'data-archive-row';

/** Marks a row's link: ↑/↓ on a link move to the neighbouring row's link. */
const ARCHIVE_LINK_ATTRIBUTE = 'data-archive-link';
export const ARCHIVE_LINK_SELECTOR = `[${ARCHIVE_LINK_ATTRIBUTE}]`;

/** An archived conversation, or a match of the archive's search with the place where the words were found. */
export function ArchiveRow({
  entry,
  now,
  leaving,
  onOpenMatch,
  onRestore,
  onRequestDelete,
}: {
  entry: ThreadSummary | ConversationMatch;
  now: Date;
  leaving: boolean;
  onOpenMatch: (match: ConversationMatch) => void;
  onRestore: () => void;
  /** `opener` is the row's menu button: focus returns to it from a cancelled dialog. */
  onRequestDelete: (opener: HTMLButtonElement | null) => void;
}) {
  const logger = useLogger();
  const t = useTranslations('shell');
  const format = useFormatter();
  const match = 'threadId' in entry ? entry : null;
  const threadId = 'id' in entry ? entry.id : entry.threadId;
  const at = 'at' in entry ? entry.at : entry.updatedAt;
  const where = useWhere(match);
  const { project, mark } = useProjectOfMatch(match);

  const found =
    where && match?.snippet ? { where, snippet: match.snippet } : null;

  const label = entry.title ?? t('thread.untitled');
  const date = formatListTime(format, entry.archivedAt ?? at, now);

  const name =
    found === null
      ? t('archive.rowName', { title: label + mark, date })
      : t('archive.foundRowName', {
          title: label + mark,
          date,
          where: found.where,
          snippet: found.snippet.text,
        });

  // A pointer click focuses the composer or the header, as a conversation link does; Enter leaves focus to the feed.
  // A match inside the conversation leaves focus to the found place.
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (match !== null) onOpenMatch(match);
    if (event.detail === 0 || (match !== null && match.place !== 'title')) {
      return;
    }

    focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger);
  };

  return (
    <li
      {...{ [ARCHIVE_ROW_ATTRIBUTE]: threadId }}
      inert={leaving}
      className={cn(
        'grid transition-[grid-template-rows] duration-(--duration-fast) motion-reduce:transition-none',
        leaving ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex min-h-10 items-center gap-1 rounded-md pr-2 hover:bg-state-hover touch:min-h-12">
          <ShellLink
            {...{ [ARCHIVE_LINK_ATTRIBUTE]: '' }}
            href={threadPath(threadId)}
            aria-label={name}
            className="focus-inset flex min-w-0 flex-1 flex-col gap-0.5 self-stretch rounded-md px-2 py-2.5 text-left text-foreground"
            onClick={open}
          >
            <span className="flex min-w-0 items-baseline gap-2 max-sm:flex-col max-sm:gap-0">
              <span className="w-full min-w-0 flex-1 truncate text-ui">
                {label}
              </span>
              <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                {date}
              </span>
            </span>
            {project !== null && (
              <span className="truncate text-caption text-muted-foreground">
                {project}
              </span>
            )}
            {found !== null && (
              <>
                <span className="truncate text-caption text-muted-foreground">
                  {found.where}
                </span>
                <span className="line-clamp-2 text-caption break-words text-muted-foreground">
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
          <ArchiveMenu
            threadId={threadId}
            title={entry.title}
            onRequestDelete={onRequestDelete}
          />
        </div>
      </div>
    </li>
  );
}

function ArchiveMenu({
  threadId,
  title,
  onRequestDelete,
}: {
  threadId: string;
  title: string | null;
  onRequestDelete: (opener: HTMLButtonElement | null) => void;
}) {
  const t = useTranslations('shell');
  const copyLink = useCopyThreadLink();
  const exportThread = useExportThread();
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={opener}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('archive.actions', {
              title: title ?? t('thread.untitled'),
            })}
            className="data-popup-open:bg-state-active"
          />
        }
      >
        <MoreHorizontalIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        <ExportThreadItem onClick={() => void exportThread(threadId, title)} />
        <CopyThreadLinkItem onClick={() => void copyLink(threadId)} />
        <DropdownMenuSeparator />
        <DeleteThreadItem onClick={() => onRequestDelete(opener.current)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
