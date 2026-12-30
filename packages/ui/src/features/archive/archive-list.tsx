'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { ConversationMatch, ThreadSummary } from '@overture-os/contracts';
import type { SearchState, SearchStore } from '@overture-os/client';
import { Button } from '../../button';
import { ShowMoreButton } from '../../show-more-button';
import { Skeleton } from '../../skeleton';
import type { PagedResource } from '../../use-resource';
import { ARCHIVE_LINK_SELECTOR } from './archive-row';

const SKELETON_ROWS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

/** ↑/↓ on a row's link move to the neighbouring row's link. */
function moveBetweenLinks(event: KeyboardEvent<HTMLElement>): void {
  const target = event.target;
  if (
    !(target instanceof HTMLElement) ||
    !target.matches(ARCHIVE_LINK_SELECTOR)
  )
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(ARCHIVE_LINK_SELECTOR),
  );
  const index = links.indexOf(target);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
  if (next === undefined || links[next] === undefined) return;
  event.preventDefault();
  links[next].focus();
}

/** The rows of `GET /api/archive` with Loading, Error and the next page. */
export function ArchiveList({
  archive,
  renderRow,
}: {
  archive: PagedResource<ThreadSummary>;
  renderRow: (thread: ThreadSummary, index: number) => ReactNode;
}) {
  const t = useTranslations('shell.archive');
  if (archive.status === 'loading') return <RowsSkeleton />;
  if (archive.status === 'error')
    return <ReadError text={t('loadFailed')} onRetry={archive.reload} />;
  return (
    <>
      <RowList>{archive.items.map(renderRow)}</RowList>
      {archive.nextCursor !== null &&
        (archive.loadMoreError !== undefined && !archive.loadingMore ? (
          <ReadError text={t('loadFailed')} onRetry={archive.loadMore} />
        ) : archive.loadingMore ? (
          <RowsSkeleton />
        ) : (
          <ShowMoreButton label={t('showMore')} onLoadMore={archive.loadMore} />
        ))}
    </>
  );
}

/** The archive search's matches, variant «Найдено», with its states. */
export function FoundRows({
  store,
  state,
  renderRow,
}: {
  store: SearchStore;
  state: SearchState;
  renderRow: (match: ConversationMatch, position: number) => ReactNode;
}) {
  const t = useTranslations('shell.archive');
  const { status, matches, nextCursor, loadingMore, loadMoreFailed } = state;
  if (status === 'failed')
    return <ReadError text={t('loadFailed')} onRetry={() => store.retry()} />;
  if (matches.length === 0)
    return status === 'ready' ? (
      <p role="status" className="px-2 py-2 text-ui text-muted-foreground">
        {t('nothingFound')}
      </p>
    ) : (
      <RowsSkeleton />
    );
  return (
    <>
      <RowList>{matches.map(renderRow)}</RowList>
      {status === 'ready' &&
        nextCursor !== null &&
        (loadingMore ? (
          <RowsSkeleton />
        ) : loadMoreFailed ? (
          <ReadError
            text={t('loadFailed')}
            onRetry={() => void store.loadMore()}
          />
        ) : (
          <ShowMoreButton
            label={t('showMore')}
            onLoadMore={() => void store.loadMore()}
          />
        ))}
    </>
  );
}

function RowList({ children }: { children: ReactNode }) {
  const t = useTranslations('shell.archive');
  return (
    <ul
      aria-label={t('list')}
      className="flex flex-col gap-0.5"
      onKeyDown={moveBetweenLinks}
    >
      {children}
    </ul>
  );
}

function ReadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslations('shell.archive');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-ui">
      <p role="alert">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}

/** Six rows of 40 px: a title bar and a date bar; the screen reader hears the screen's loading text. */
function RowsSkeleton() {
  const t = useTranslations('shell.archive');
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <span className="sr-only">{t('loading')}</span>
      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden
          className="flex h-10 items-center justify-between gap-4 px-2"
        >
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3 w-14" />
        </div>
      ))}
    </div>
  );
}
