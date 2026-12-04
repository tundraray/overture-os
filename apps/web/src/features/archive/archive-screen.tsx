'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { ConversationMatch, ThreadSummary } from '@overture-os/contracts';
import { ArchiveIcon, RotateCwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { PageContainer } from '@/components/page-container';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  usePagedResource,
  type Page,
  type PagedResource,
} from '@/hooks/use-resource';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { focusShellTarget, isFinePointer } from '@/lib/focus';
import { logger } from '@/lib/logger';
import {
  isSearchActive,
  matchKey,
  type SearchStore,
} from '@/features/search/search-store';
import { useWhere } from '@/features/search/search-result';
import { DeleteThreadDialog } from '@/features/shell/history/delete-thread-dialog';
import { useRestoreFromArchive } from '@/features/shell/history/use-restore-from-archive';
import { useShellServices } from '@/features/shell/shell-actions';
import { useNow } from '@/features/shell/use-now';
import {
  ARCHIVE_LINK_ATTRIBUTE,
  ARCHIVE_ROW_ATTRIBUTE,
  ArchiveRow,
} from './archive-row';

const ARCHIVE_LINK_SELECTOR = `a[${ARCHIVE_LINK_ATTRIBUTE}]`;

/** The loading rows (archive-row.md, Loading). */
const SKELETON_ROWS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

/** "Show more" starts the next page this far before it scrolls into view, as the conversation list does (SB-10). */
const AUTO_LOAD_ROOT_MARGIN = '0px 0px 200px 0px';

/** A conversation asked to be deleted from the archive. */
type PendingDelete = { threadId: string; title: string | null };

/** ↑/↓ on a row's link move to the neighbouring row's link (archive-row.md, Accessibility). */
function moveBetweenLinks(event: KeyboardEvent<HTMLElement>): void {
  const target = event.target;
  if (
    !(target instanceof HTMLAnchorElement) ||
    !target.matches(ARCHIVE_LINK_SELECTOR)
  )
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLAnchorElement>(
      ARCHIVE_LINK_SELECTOR,
    ),
  );
  const index = links.indexOf(target);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
  if (next === undefined || links[next] === undefined) return;
  event.preventDefault();
  links[next].focus();
}

/** The next row's id, else the previous one's: focus goes there once this row has left (archive-row.md). */
function neighbourOf(
  root: HTMLElement | null,
  threadId: string,
): string | null {
  if (root === null) return null;
  const ids = Array.from(
    root.querySelectorAll<HTMLElement>(`[${ARCHIVE_ROW_ATTRIBUTE}]`),
  ).map((row) => row.getAttribute(ARCHIVE_ROW_ATTRIBUTE) ?? '');
  const index = ids.indexOf(threadId);
  if (index === -1) return null;
  return (
    ids.slice(index + 1).find((id) => id !== threadId) ??
    ids
      .slice(0, index)
      .reverse()
      .find((id) => id !== threadId) ??
    null
  );
}

/** A pointer click focuses the composer or the header, as a conversation link does; Enter leaves focus to the feed. */
function focusAfterOpen(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.detail === 0) return;
  focusShellTarget(isFinePointer() ? 'composer' : 'page-title');
}

/**
 * HO-07: the archive screen of "Chats" in the 1024 px column — its search, the archived conversations last archived
 * first by pages of 20, "Restore" and "Delete" on each, and the states Loading, Empty, Nothing found and Error. It
 * reads on open and after its own change (read-on-open.md); a change on another device shows on the next visit.
 */
export function ArchiveScreen() {
  const t = useTranslations('shell.archive');
  const services = useShellServices();
  const search = services.archiveSearch;
  const query = useStore(search, (state) => state.query);
  const searching = useStore(search, isSearchActive);
  const restoreFromArchive = useRestoreFromArchive();
  const tThread = useTranslations('shell.thread');
  const rootRef = useRef<HTMLDivElement>(null);
  const loadPage = useCallback(
    async (cursor: string | null): Promise<Page<ThreadSummary>> => {
      const page = await services.apiClient.listArchive(cursor ?? undefined);
      return { items: page.threads, nextCursor: page.nextCursor };
    },
    [services],
  );
  const archive = usePagedResource(loadPage, 'archive', 'archive');
  // Rows collapsing while their restore or deletion runs.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteFinalFocus = useRef<HTMLElement | null>(null);
  // Focus after a row left: the neighbour's id, `null` — the screen's title; `undefined` — nothing pending.
  const focusAfterLeave = useRef<string | null | undefined>(undefined);
  const matches = useStore(search, (state) => state.matches);

  const setLeavingOf = (threadId: string, on: boolean): void =>
    setLeaving((current) => {
      const next = new Set(current);
      if (on) next.add(threadId);
      else next.delete(threadId);
      return next;
    });

  // The screen read again after its change: the neighbour's link, or the title once the archive is empty.
  useEffect(() => {
    const pending = focusAfterLeave.current;
    if (pending === undefined || archive.status !== 'ready') return;
    focusAfterLeave.current = undefined;
    const link =
      pending === null
        ? null
        : rootRef.current?.querySelector<HTMLElement>(
            `[${ARCHIVE_ROW_ATTRIBUTE}="${CSS.escape(pending)}"] ${ARCHIVE_LINK_SELECTOR}`,
          );
    if (link) link.focus();
    else focusShellTarget('page-title');
  }, [archive.status, archive.items, matches]);

  /** Re-reads the screen from page 1 after a change, and the search's matches while it searches. */
  const readAgain = (): void => {
    archive.reload();
    if (isSearchActive(search.getState())) search.retry();
  };

  const restore = async (threadId: string, title: string | null) => {
    const neighbour = neighbourOf(rootRef.current, threadId);
    setLeavingOf(threadId, true);
    const restored = await restoreFromArchive(threadId);
    if (!restored) {
      setLeavingOf(threadId, false);
      return;
    }
    toast(tThread('restored', { title: title ?? tThread('untitled') }));
    focusAfterLeave.current = neighbour;
    readAgain();
  };

  const requestDelete = (threadId: string, title: string | null): void => {
    deleteFinalFocus.current =
      rootRef.current?.querySelector<HTMLElement>(
        `[${ARCHIVE_ROW_ATTRIBUTE}="${CSS.escape(threadId)}"] button[aria-haspopup]`,
      ) ?? null;
    setPendingDelete({ threadId, title });
    setDeleteOpen(true);
  };

  const confirmDelete = async (): Promise<void> => {
    if (pendingDelete === null) return;
    const { threadId } = pendingDelete;
    const neighbour = neighbourOf(rootRef.current, threadId);
    // Focus is placed once the screen is read again, not by the closing dialog.
    deleteFinalFocus.current = null;
    setLeavingOf(threadId, true);
    try {
      // The list adapter's deletion, as from a sidebar row: it shows "Deleted" or the failure and logs it.
      await services.listAdapter.delete(threadId);
    } catch (error) {
      if (!isApiRequestError(error))
        logger.error('archive: thread delete failed', {
          threadId,
          ...describeApiError(error),
        });
      setLeavingOf(threadId, false);
      return;
    }
    focusAfterLeave.current = neighbour;
    readAgain();
  };

  const empty =
    archive.status === 'ready' && archive.items.length === 0 && query === '';

  const rowControls = (threadId: string, title: string | null) => ({
    leaving: leaving.has(threadId),
    onRestore: () => void restore(threadId, title),
    onRequestDelete: () => requestDelete(threadId, title),
  });

  return (
    <PageContainer variant="wide">
      <div ref={rootRef} className="flex flex-1 flex-col gap-2">
        {empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-sm leading-5">
            <ArchiveIcon
              aria-hidden
              className="mb-2 size-6 text-subtle-foreground"
            />
            <p className="font-medium text-foreground">{t('empty')}</p>
            <p className="max-w-md text-muted-foreground">{t('emptyHint')}</p>
          </div>
        ) : (
          <>
            <ArchiveSearchField store={search} />
            {searching ? (
              <FoundRows
                store={search}
                renderRow={(match, position) => (
                  <FoundRow
                    key={matchKey(match)}
                    match={match}
                    onOpen={(event) => {
                      search.open(match, position);
                      if (match.place === 'title') focusAfterOpen(event);
                    }}
                    {...rowControls(match.threadId, match.title)}
                  />
                )}
              />
            ) : (
              <ArchiveList
                archive={archive}
                renderRow={(thread) => (
                  <ArchiveRowOfList
                    key={thread.id}
                    thread={thread}
                    {...rowControls(thread.id, thread.title)}
                  />
                )}
              />
            )}
          </>
        )}
      </div>
      {pendingDelete !== null && (
        <DeleteThreadDialog
          open={deleteOpen}
          threadId={pendingDelete.threadId}
          threadTitle={pendingDelete.title ?? tThread('untitled')}
          onConfirm={() => void confirmDelete()}
          onOpenChange={setDeleteOpen}
          finalFocus={deleteFinalFocus}
        />
      )}
    </PageContainer>
  );
}

type RowControls = {
  leaving: boolean;
  onRestore: () => void;
  onRequestDelete: () => void;
};

function ArchiveRowOfList({
  thread,
  ...controls
}: { thread: ThreadSummary } & RowControls) {
  const now = useNow();
  return (
    <ArchiveRow
      threadId={thread.id}
      title={thread.title}
      // GET /api/archive returns archived conversations only.
      archivedAt={thread.archivedAt ?? thread.updatedAt}
      now={now}
      found={null}
      onOpen={focusAfterOpen}
      {...controls}
    />
  );
}

function FoundRow({
  match,
  onOpen,
  ...controls
}: {
  match: ConversationMatch;
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
} & RowControls) {
  const now = useNow();
  const where = useWhere(match);
  return (
    <ArchiveRow
      threadId={match.threadId}
      title={match.title}
      // The archive search returns archived conversations only.
      archivedAt={match.archivedAt ?? match.at}
      now={now}
      found={
        where === null || match.snippet === null
          ? null
          : { where, snippet: match.snippet }
      }
      onOpen={onOpen}
      {...controls}
    />
  );
}

/** The field searches only the archive, from two characters after a pause; Esc and «✕» bring the whole archive back. */
function ArchiveSearchField({ store }: { store: SearchStore }) {
  const t = useTranslations('shell.archive');
  const tSearch = useTranslations('shell.search');
  const query = useStore(store, (state) => state.query);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div role="search" className="relative">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle-foreground"
      />
      <Input
        ref={inputRef}
        type="search"
        value={query}
        aria-label={t('searchLabel')}
        placeholder={t('searchLabel')}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => store.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || query === '') return;
          event.preventDefault();
          store.clear();
        }}
        className="pr-9 pl-8 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {query !== '' && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={tSearch('clear')}
          className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
          onClick={() => {
            store.clear();
            inputRef.current?.focus();
          }}
        >
          <XIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** The rows of `GET /api/archive` with Loading, Error and the next page. */
function ArchiveList({
  archive,
  renderRow,
}: {
  archive: PagedResource<ThreadSummary>;
  renderRow: (thread: ThreadSummary) => ReactNode;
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
          <ShowMore onLoadMore={archive.loadMore} />
        ))}
    </>
  );
}

/** The archive search's matches, variant «Найдено», with its states (UXRD HO-07). */
function FoundRows({
  store,
  renderRow,
}: {
  store: SearchStore;
  renderRow: (match: ConversationMatch, position: number) => ReactNode;
}) {
  const t = useTranslations('shell.archive');
  const status = useStore(store, (state) => state.status);
  const matches = useStore(store, (state) => state.matches);
  const nextCursor = useStore(store, (state) => state.nextCursor);
  const loadingMore = useStore(store, (state) => state.loadingMore);
  const loadMoreFailed = useStore(store, (state) => state.loadMoreFailed);
  if (status === 'failed')
    return <ReadError text={t('loadFailed')} onRetry={() => store.retry()} />;
  if (matches.length === 0)
    return status === 'ready' ? (
      <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
        {t('nothingFound')}
      </p>
    ) : (
      <RowsSkeleton />
    );
  return (
    <>
      <RowList>
        {matches.map((match, index) => renderRow(match, index + 1))}
      </RowList>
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
          <ShowMore onLoadMore={() => void store.loadMore()} />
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

/** "Show more": a click, or the button nearing the page's visible edge, reads the next page. */
function ShowMore({ onLoadMore }: { onLoadMore: () => void }) {
  const t = useTranslations('shell.archive');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const loadOnView = useEffectEvent(onLoadMore);

  useEffect(() => {
    const button = buttonRef.current;
    if (button === null) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) loadOnView();
      },
      {
        root: button.closest('[data-slot="page-scroller"]'),
        rootMargin: AUTO_LOAD_ROOT_MARGIN,
      },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, []);

  return (
    <Button
      ref={buttonRef}
      variant="ghost"
      size="sm"
      className="w-full"
      onClick={onLoadMore}
    >
      {t('showMore')}
    </Button>
  );
}

function ReadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslations('shell.archive');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-sm leading-5">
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
