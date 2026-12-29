'use client';

import {
  useState,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type KeyboardEvent,
} from 'react';
import { useTranslations } from 'use-intl';
import type { ConversationMatch, ThreadSummary } from '@overture-os/contracts';
import {
  isConversationShown,
  isSearchActive,
  matchKey,
  type SearchStore,
  type SearchState,
} from '@overture-os/client';
import { ArchiveIcon, RotateCwIcon, SearchIcon, XIcon } from 'lucide-react';
import { Button } from './button';
import { Input } from './input';
import { Skeleton } from './skeleton';
import { ShowMoreButton } from './show-more-button';
import { useNow } from './use-now';
import { useAccess } from './lib/shell/shell-services';
import { useShownSearch } from './lib/shell/use-shown-search';
import {
  ArchiveRow,
  ARCHIVE_LINK_ATTRIBUTE,
  ARCHIVE_ROW_ATTRIBUTE,
} from './archive-row';

const ARCHIVE_LINK_SELECTOR = `[${ARCHIVE_LINK_ATTRIBUTE}]`;

/** The loading rows (archive-row.md, Loading). */
const SKELETON_ROWS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

/** ↑/↓ on a row's link move to the neighbouring row's link (archive-row.md, Accessibility). */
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

export type ArchivePages = {
  status: 'loading' | 'ready' | 'error';
  items: ThreadSummary[];
  nextCursor: string | null;
  reload: () => void;
  loadMore: () => void;
  loadingMore: boolean;
  loadMoreError: unknown;
};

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

export function useArchiveRows(
  archive: ArchivePages,
  search: SearchStore,
  focusTitle: () => void,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  // Focus after a row left: the neighbour's id, `null` — the screen's title; `undefined` — nothing pending.
  const focusAfterLeave = useRef<string | null | undefined>(undefined);
  const matches = useSyncExternalStore(
    search.subscribe,
    search.getState,
    search.getInitialState,
  ).matches;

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
    else focusTitle();
  }, [archive.status, archive.items, matches, focusTitle]);

  async function removeRow(
    threadId: string,
    operation: () => Promise<boolean>,
  ) {
    const neighbour = neighbourOf(rootRef.current, threadId);
    setLeavingOf(threadId, true);
    if (!(await operation())) {
      setLeavingOf(threadId, false);
      return;
    }
    focusAfterLeave.current = neighbour;
    archive.reload();
    if (isSearchActive(search.getState())) search.retry();
  }

  return { rootRef, leaving, removeRow };
}

export function ArchiveView({
  archive,
  search,
  link,
  menu,
  leaving,
  onRestore,
}: {
  archive: ArchivePages;
  search: SearchStore;
  link: (
    item: ThreadSummary | ConversationMatch,
    open: () => void,
  ) => ReactElement;
  menu: (threadId: string, title: string | null) => ReactNode;
  leaving: ReadonlySet<string>;
  onRestore: (threadId: string, title: string | null) => void;
}) {
  const t = useTranslations('shell.archive');
  const state = useShownSearch(search);
  const access = useAccess();
  const items = archive.items.filter(({ id }) =>
    isConversationShown(access, id),
  );
  const now = useNow();

  if (archive.status === 'ready' && !items.length && state.query === '')
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-ui">
        <ArchiveIcon
          aria-hidden
          className="mb-2 size-6 text-subtle-foreground"
        />
        <p className="font-medium text-foreground">{t('empty')}</p>
        <p className="max-w-md text-muted-foreground">{t('emptyHint')}</p>
      </div>
    );

  function renderRow(entry: ThreadSummary | ConversationMatch, index: number) {
    const match = 'threadId' in entry ? entry : null;
    const threadId = 'id' in entry ? entry.id : entry.threadId;
    const at = 'at' in entry ? entry.at : entry.updatedAt;
    return (
      <ArchiveRow
        key={match ? matchKey(match) : threadId}
        threadId={threadId}
        title={entry.title}
        archivedAt={entry.archivedAt ?? at}
        now={now}
        match={match}
        link={link(entry, () => {
          if (match) search.open(match, index + 1);
        })}
        menu={menu(threadId, entry.title)}
        leaving={leaving.has(threadId)}
        onRestore={() => onRestore(threadId, entry.title)}
      />
    );
  }
  return (
    <>
      <ArchiveSearchField store={search} query={state.query} />
      {isSearchActive(state) ? (
        <FoundRows store={search} state={state} renderRow={renderRow} />
      ) : (
        <ArchiveList archive={{ ...archive, items }} renderRow={renderRow} />
      )}
    </>
  );
}

/** The field searches only the archive, from two characters after a pause; Esc and «✕» bring the whole archive back. */
function ArchiveSearchField({
  store,
  query,
}: {
  store: SearchStore;
  query: string;
}) {
  const t = useTranslations('shell.archive');
  const tSearch = useTranslations('shell.search');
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
  archive: ArchivePages;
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

/** The archive search's matches, variant «Найдено», with its states (UXRD HO-07). */
function FoundRows({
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
