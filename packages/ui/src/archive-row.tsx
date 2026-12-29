'use client';

import type { ReactElement, ReactNode } from 'react';
import { useRender } from '@base-ui/react/use-render';
import type { ConversationMatch } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'use-intl';
import { formatListTime } from './formats';
import { Button } from './button';
import { MarkedTextView } from './marked-text';
import { useProjectOfMatch, useWhere } from './search-result';
import { cn } from './utils';

/** Holds the conversation id on a row: the screen finds a row's link by it after a restore or a deletion. */
export const ARCHIVE_ROW_ATTRIBUTE = 'data-archive-row';

/** Marks a row's link: ↑/↓ on a link move to the neighbouring row's link (archive-row.md, Accessibility). */
export const ARCHIVE_LINK_ATTRIBUTE = 'data-archive-link';

export function ArchiveRow({
  threadId,
  title,
  archivedAt,
  now,
  match,
  leaving,
  link,
  onRestore,
  menu,
}: {
  threadId: string;
  title: string | null;
  archivedAt: string;
  now: Date;
  match: ConversationMatch | null;
  leaving: boolean;
  link: ReactElement;
  onRestore: () => void;
  menu: ReactNode;
}) {
  const where = useWhere(match);
  const { project, mark } = useProjectOfMatch(match);
  const found =
    where && match?.snippet ? { where, snippet: match.snippet } : null;
  const t = useTranslations('shell');
  const format = useFormatter();
  const label = title ?? t('thread.untitled');
  const date = formatListTime(format, archivedAt, now);
  const name =
    found === null
      ? t('archive.rowName', { title: label + mark, date })
      : t('archive.foundRowName', {
          title: label + mark,
          date,
          where: found.where,
          snippet: found.snippet.text,
        });
  const rowProps = { [ARCHIVE_ROW_ATTRIBUTE]: threadId };
  const open = useRender({
    defaultTagName: 'button',
    render: link,
    props: {
      [ARCHIVE_LINK_ATTRIBUTE]: '',
      'aria-label': name,
      className:
        'focus-inset flex min-w-0 flex-1 flex-col gap-0.5 self-stretch rounded-md px-2 py-2.5 text-left text-foreground',
      children: (
        <>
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
        </>
      ),
    },
  });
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
          {open}
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 touch:h-9"
            aria-label={t('archive.restoreName', { title: label })}
            onClick={onRestore}
          >
            {t('archive.restore')}
          </Button>
          {menu}
        </div>
      </div>
    </li>
  );
}
