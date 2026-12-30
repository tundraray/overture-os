'use client';

import { ArchiveIcon, SearchIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  describeApiError,
  isApiRequestError,
  isConversationShown,
  isSearchActive,
  matchKey,
  type SearchStore,
} from '@overture-os/client';
import type { ConversationMatch, ThreadSummary } from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { focusShellTarget } from '../../focus';
import { nearestSurvivingKey } from '../../history-focus';
import { Input } from '../../input';
import { DeleteThreadDialog } from '../../lib/shell/delete-thread-dialog';
import { useAccess, useShellServices } from '../../lib/shell/shell-services';
import { useRestoreFromArchive } from '../../lib/shell/use-restore-from-archive';
import { useShownSearch } from '../../lib/shell/use-shown-search';
import { PageContainer } from '../../page-container';
import { useNow } from '../../use-now';
import {
  usePagedResource,
  type Page,
  type PagedResource,
} from '../../use-resource';

import { ArchiveList, FoundRows } from './archive-list';
import {
  ARCHIVE_LINK_SELECTOR,
  ARCHIVE_ROW_ATTRIBUTE,
  ArchiveRow,
} from './archive-row';

/** A conversation asked to be deleted from the archive. */
type PendingDelete = { threadId: string; title: string | null };

/** The next row's id, else the previous one's: focus goes there once this row has left. */
function neighbourOf(
  root: HTMLElement | null,
  threadId: string,
): string | null {
  const ids = Array.from(
    root?.querySelectorAll<HTMLElement>(`[${ARCHIVE_ROW_ATTRIBUTE}]`) ?? [],
  ).map((row) => row.getAttribute(ARCHIVE_ROW_ATTRIBUTE) ?? '');
  // One conversation may stand in several rows of the search.
  return nearestSurvivingKey(ids, threadId, (id) => id !== threadId) ?? null;
}

/** The rows leaving the archive, and focus once the screen is read again without them. */
function useLeavingRows(
  archive: PagedResource<ThreadSummary>,
  search: SearchStore,
) {
  const logger = useLogger();
  // The store's own array: it changes only with an answer, so focus waits for the rows to be read again.
  const matches = useStore(search, (state) => state.matches);
  const rootRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  // Focus after a row left: the neighbour's id, `null` — the screen's title; `undefined` — nothing pending.
  const focusAfterLeave = useRef<string | null | undefined>(undefined);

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
    else focusShellTarget('page-title', logger);
  }, [archive.status, archive.items, matches, logger]);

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

/**
 * The archive screen of "Chats" in the 1024 px column — its search, the archived conversations last archived
 * first by pages of 20, "Restore" and "Delete" on each, and the states Loading, Empty, Nothing found and Error. It
 * reads on open and after its own change; a change on another device shows on the next visit.
 */
export function ArchiveScreen() {
  const logger = useLogger();
  const services = useShellServices();
  const access = useAccess();
  const now = useNow();
  const search = services.archiveSearch;
  const searchState = useShownSearch(search);
  const restoreFromArchive = useRestoreFromArchive();
  const tThread = useTranslations('shell.thread');
  const loadPage = useCallback(
    async (cursor: string | null): Promise<Page<ThreadSummary>> => {
      const page = await services.apiClient.listArchive(cursor ?? undefined);
      return { items: page.threads, nextCursor: page.nextCursor };
    },
    [services],
  );
  const archive = usePagedResource(loadPage, 'archive', 'archive');
  const threads = archive.items.filter(({ id }) =>
    isConversationShown(access, id),
  );
  const { rootRef, leaving, removeRow } = useLeavingRows(archive, search);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteFinalFocus = useRef<HTMLElement | null>(null);

  const restore = (threadId: string, title: string | null) =>
    removeRow(threadId, async () => {
      if (!(await restoreFromArchive(threadId))) return false;
      toast(tThread('restored', { title: title ?? tThread('untitled') }));
      return true;
    });

  const requestDelete = (
    threadId: string,
    title: string | null,
    opener: HTMLButtonElement | null,
  ): void => {
    deleteFinalFocus.current = opener;
    setPendingDelete({ threadId, title });
    setDeleteOpen(true);
  };

  const confirmDelete = async (): Promise<void> => {
    if (pendingDelete === null) return;
    const { threadId } = pendingDelete;
    deleteFinalFocus.current = null;
    await removeRow(threadId, async () => {
      try {
        // The list adapter's deletion, as from a sidebar row: it shows "Deleted" or the failure and logs it.
        await services.listAdapter.delete(threadId);
        return true;
      } catch (error) {
        if (!isApiRequestError(error))
          logger.error('archive: thread delete failed', {
            threadId,
            ...describeApiError(error),
          });
        return false;
      }
    });
  };

  const renderRow = (
    entry: ThreadSummary | ConversationMatch,
    index: number,
  ) => {
    const threadId = 'id' in entry ? entry.id : entry.threadId;
    return (
      <ArchiveRow
        key={'threadId' in entry ? matchKey(entry) : threadId}
        entry={entry}
        now={now}
        leaving={leaving.has(threadId)}
        onOpenMatch={(match) => search.open(match, index + 1)}
        onRestore={() => void restore(threadId, entry.title)}
        onRequestDelete={(opener) =>
          requestDelete(threadId, entry.title, opener)
        }
      />
    );
  };

  return (
    <PageContainer variant="wide">
      <div ref={rootRef} className="flex flex-1 flex-col gap-2">
        {archive.status === 'ready' &&
        threads.length === 0 &&
        searchState.query === '' ? (
          <EmptyArchive />
        ) : (
          <>
            <ArchiveSearchField store={search} query={searchState.query} />
            {isSearchActive(searchState) ? (
              <FoundRows
                store={search}
                state={searchState}
                renderRow={renderRow}
              />
            ) : (
              <ArchiveList
                archive={{ ...archive, items: threads }}
                renderRow={renderRow}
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

function EmptyArchive() {
  const t = useTranslations('shell.archive');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-ui">
      <ArchiveIcon aria-hidden className="mb-2 size-6 text-subtle-foreground" />
      <p className="font-medium text-foreground">{t('empty')}</p>
      <p className="max-w-md text-muted-foreground">{t('emptyHint')}</p>
    </div>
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
