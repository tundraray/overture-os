'use client';

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useAui, useAuiState } from '@assistant-ui/react';
import type { NotificationLevel } from '@overture-os/contracts';
import { useStore } from 'zustand';
import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';

import {
  createCoalescedRunner,
  groupThreads,
  shownState,
  eachOf,
  type ListPlaceActions,
  markItemsOf,
  type Mark,
  besideTabOf,
  selectedTabOf,
  describeApiError,
  isApiRequestError,
  type ThreadGroup,
  type ThreadListEntry,
  listEntriesOf,
  SELECTED_TARGET,
} from '@overture-os/client';
import { Button } from '../../../button';
import { ChatHistoryEmpty, ChatHistoryError } from '../../../chat-sidebar';
import { HistoryGroups } from '../../../history-groups';
import type { RowPlace } from '../../../move-to-section-menu';
import {
  type RowSelection,
  HistorySelection,
} from '../../../history-selection';
import { Skeleton } from '../../../skeleton';
import { useNow } from '../../../use-now';
import {
  actionsButtonOf,
  focusTargetAmong,
  focusTargetAfterRemoval,
  rowsOf,
  THREAD_ROW_ATTRIBUTE,
  THREAD_LINK_SELECTOR,
} from '../../../history-focus';
import type { SelectionActions } from '../../../selection-bar';
import { useAppPath, useLogger } from '../../../app-platform';
import { focusAfterNewChat, focusShellTarget } from '../../../focus';
import {
  useShellServices,
  useAccess,
  useShellStatus,
} from '../../../lib/shell/shell-services';
import { useOpenBranch } from '../../chat/thread/use-open-branch';
import { DeleteThreadDialog } from '../../../lib/shell/delete-thread-dialog';
import { ThreadHistoryItem } from './thread-history-item';
import { useEnableNotifications } from '../../../lib/shell/use-enable-notifications';
import {
  useRestoreFromArchive,
  useUnarchiveThread,
} from '../../../lib/shell/use-restore-from-archive';
import { useArchivedNotice, useArchiveThread } from './use-archive-thread';

export type ThreadHistoryListState =
  | { kind: 'loading' }
  | { kind: 'error'; onRetry: () => void }
  | { kind: 'ready'; groups: readonly ThreadGroup[] };

/** What started a next-page load: only a keyboard start moves focus to the first new thread (UXRD 6.8 Loaded). */
export type LoadMoreSource = 'keyboard' | 'pointer' | 'viewport';

/** SB-10: the runtime's `hasMore`/`isLoadingMore`, ShellStatus `loadMoreFailed` and `threads.loadMore()`. */
export type ThreadListPagination = {
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMoreFailed: boolean;
  onLoadMore: (source: LoadMoreSource) => void;
};

/** What the view hands each row: `onRequestDelete` opens DLG-01 for it, `place` drives its HO-03 items. */
export type RowControls = {
  onRequestDelete: () => void;
  /** "Archive" (HO-05): the row leaves the list, focus moves on and the notice offers "Restore". */
  onArchive: () => void;
  place: RowPlace;
  /** The row is being dragged onto a section (HO-04). */
  dragged: boolean;
  selection: RowSelection;
};

/**
 * The archive of a row and the return from it (KD-2): `archive` resolves false when the server refused (the library
 * shows the row again and the adapter reports MC-5); `restore` re-reads page 1 and resolves false on a refusal.
 */
export type ListArchiving = {
  archive: (entry: ThreadListEntry) => Promise<boolean>;
  restore: (remoteId: string) => Promise<boolean>;
};

export type ThreadHistoryListViewProps = {
  state: ThreadHistoryListState;
  pagination: ThreadListPagination;
  /** Renders one SB-06 row; the container decides which row is active. */
  renderItem: (entry: ThreadListEntry, row: RowControls) => ReactNode;
  places: ListPlaceActions;
  archiving: ListArchiving;
  /** The thread open in the main area: after its deletion focus follows the route change, not the list. */
  openThreadId: string | undefined;
  /** A deletion confirmed in DLG-01. */
  onDelete: (entry: ThreadListEntry) => void;
  /** The selection panel's actions (read-marks KD-7). */
  selectionActions: SelectionActions;
};

/** Widths of the seven loading rows (UXRD 6.4 Loading). */
const SKELETON_ROW_WIDTHS = [
  '44%',
  '72%',
  '56%',
  '88%',
  '64%',
  '48%',
  '76%',
] as const;

/** Widths of the three next-page loading rows (UXRD 6.8 Loading). */
const MORE_SKELETON_ROW_WIDTHS = ['68%', '52%', '80%'] as const;

/** SB-10 starts the next page this far before it scrolls into view (UXRD 6.8 Default). */
const AUTO_LOAD_ROOT_MARGIN = '0px 0px 200px 0px';

/** The shortest gap between two re-reads of page 1 by live changes (design-web.md, KD-2). */
const TREE_RELOAD_INTERVAL_MS = 1000;

/** The sidebar's scroll container: the observer's root, so the 200 px margin applies to its edge. */
const SIDEBAR_SCROLL_SELECTOR = '[data-sidebar="content"]';

/** A click with `detail === 0` came from Enter/Space, not a pointer. */
const clickSource = (event: MouseEvent<HTMLElement>): LoadMoreSource =>
  event.detail === 0 ? 'keyboard' : 'pointer';

const entryIdsOf = (state: ThreadHistoryListState): ReadonlySet<string> =>
  new Set(
    state.kind === 'ready'
      ? state.groups.flatMap((group) => group.entries.map((entry) => entry.id))
      : [],
  );

/**
 * SB-04/05/09/10, HO-01, HO-02: the thread list — the pinned ones, the sections and the date groups — its loading
 * skeleton, empty text, load error and next page; DLG-01 for its rows, MC-4 for its sections, the new section's field.
 */
export function ThreadHistoryListView({
  state,
  pagination,
  renderItem,
  places,
  archiving,
  openThreadId,
  onDelete,
  selectionActions,
}: ThreadHistoryListViewProps) {
  const logger = useLogger();
  const { composerSeed } = useShellServices();
  const showArchivedNotice = useArchivedNotice();
  const t = useTranslations('shell');
  const rootRef = useRef<HTMLDivElement>(null);
  // The entry outlives `deleteOpen` so the dialog keeps its text through the exit animation.
  const [pendingDelete, setPendingDelete] = useState<ThreadListEntry | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteFinalFocus = useRef<HTMLElement | null>(null);
  // "Retry" unmounts while the list reloads: focus follows to the result (UXRD 6.4 Error).
  const retryHadFocus = useRef(false);
  // Threads on screen when a keyboard-started next-page load began; null for pointer and viewport starts.
  const idsBeforeKeyboardLoad = useRef<ReadonlySet<string> | null>(null);
  const { isLoadingMore, loadMoreFailed } = pagination;
  // An archived or deleted conversation's neighbour (or the composer) takes focus once their rows have left the list
  // (HO-05, read-marks KD-7).
  const focusWhenRemoved = useRef<{
    entryIds: readonly string[];
    focus: () => void;
  } | null>(null);
  // "Restore" in the notice: the returned row's link takes focus once page 1 is drawn again, else the first link.
  const [restoredEntry, setRestoredEntry] = useState<string | null>(null);

  useEffect(() => {
    const pending = focusWhenRemoved.current;
    if (pending === null || state.kind !== 'ready') return;
    const listed = entryIdsOf(state);
    if (pending.entryIds.some((entryId) => listed.has(entryId))) return;
    focusWhenRemoved.current = null;
    pending.focus();
  }, [state]);

  useEffect(() => {
    const root = rootRef.current;
    if (restoredEntry === null || state.kind !== 'ready' || root === null)
      return;
    setRestoredEntry(null);
    focusTargetAmong(root, [restoredEntry])?.focus();
  }, [restoredEntry, state]);

  useEffect(() => {
    if (!retryHadFocus.current || state.kind === 'loading') return;
    retryHadFocus.current = false;
    const selector =
      state.kind === 'ready' ? THREAD_LINK_SELECTOR : '[data-list-retry]';
    rootRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [state.kind]);

  // UXRD 6.8 Loaded: a keyboard-started load focuses the first new thread; a failed one, SB-10 "Retry".
  useEffect(() => {
    const idsBefore = idsBeforeKeyboardLoad.current;
    const root = rootRef.current;
    if (idsBefore === null || isLoadingMore || root === null) return;
    idsBeforeKeyboardLoad.current = null;
    const target = loadMoreFailed
      ? root.querySelector<HTMLElement>('[data-load-more-retry]')
      : rowsOf(root)
          .find(
            (row) =>
              !idsBefore.has(row.getAttribute(THREAD_ROW_ATTRIBUTE) ?? ''),
          )
          ?.querySelector<HTMLElement>(THREAD_LINK_SELECTOR);
    target?.focus();
  }, [isLoadingMore, loadMoreFailed]);

  const loadMore = (source: LoadMoreSource): void => {
    idsBeforeKeyboardLoad.current =
      source === 'keyboard' ? entryIdsOf(state) : null;
    pagination.onLoadMore(source);
  };

  const requestDelete = (entry: ThreadListEntry): void => {
    const root = rootRef.current;
    deleteFinalFocus.current =
      root === null ? null : actionsButtonOf(root, entry.id);
    setPendingDelete(entry);
    setDeleteOpen(true);
  };

  const confirmDelete = (): void => {
    if (pendingDelete === null) return;
    const root = rootRef.current;
    // The open thread hands focus to the route change; any other moves it to a neighbour picked before its row leaves.
    deleteFinalFocus.current =
      pendingDelete.id === openThreadId || root === null
        ? null
        : focusTargetAfterRemoval(root, [pendingDelete.id]);
    onDelete(pendingDelete);
  };

  // A reply may start or finish while the dialog is open: the A-4 paragraph follows the live entry.
  const liveDeleteEntry =
    pendingDelete !== null && state.kind === 'ready'
      ? (state.groups
          .flatMap((group) => group.entries)
          .find((entry) => entry.id === pendingDelete.id) ?? pendingDelete)
      : pendingDelete;
  const restore = async (entry: ThreadListEntry): Promise<void> => {
    if (entry.remoteId === undefined) return;
    if (await archiving.restore(entry.remoteId)) setRestoredEntry(entry.id);
  };

  // UXRD, «Фокус после действий»: when the open conversation is among the removed ones it keeps the screen, so focus
  // goes to its composer; otherwise to the neighbour picked before their rows leave.
  const focusAfterRemoval = (entries: readonly ThreadListEntry[]): void => {
    const root = rootRef.current;
    const entryIds = entries.map((entry) => entry.id);
    const openAmong = entries.some((entry) => entry.id === openThreadId);
    const neighbour =
      openAmong || root === null
        ? null
        : focusTargetAfterRemoval(root, entryIds);
    focusWhenRemoved.current = {
      entryIds,
      focus: () =>
        openAmong ? focusShellTarget('composer', logger) : neighbour?.focus(),
    };
  };

  const archive = async (entry: ThreadListEntry): Promise<void> => {
    focusAfterRemoval([entry]);
    if (!(await archiving.archive(entry))) return;
    showArchivedNotice(entry.title, () => void restore(entry));
  };

  const groups = state.kind === 'ready' ? state.groups : [];

  return (
    <div ref={rootRef} className="flex flex-col">
      <HistorySelection
        groups={state.kind === 'ready' ? groups : undefined}
        actions={selectionActions}
        openThreadId={openThreadId}
        focusComposer={() => focusShellTarget('composer', logger)}
        onOpenMessage={() => composerSeed.open(SELECTED_TARGET)}
      >
        {(selectionFor) => (
          <>
            {state.kind === 'loading' && <ListSkeleton />}
            {state.kind === 'error' && (
              <ChatHistoryError
                message={t('list.loadFailed')}
                retry={t('list.retry')}
                onRetry={(event) => {
                  retryHadFocus.current =
                    document.activeElement === event.currentTarget;
                  state.onRetry();
                }}
              />
            )}
            {state.kind === 'ready' && state.groups.length === 0 && (
              <ChatHistoryEmpty
                title={t('list.empty')}
                hint={t('list.emptyHint')}
              />
            )}
            <HistoryGroups
              groups={groups}
              places={places}
              renderItem={(entry, placement) =>
                renderItem(entry, {
                  ...placement,
                  selection: selectionFor(entry),
                  onRequestDelete: () => requestDelete(entry),
                  onArchive: () => void archive(entry),
                })
              }
            />
            {state.kind === 'ready' && pagination.hasMore && (
              <NextPage
                isLoadingMore={isLoadingMore}
                loadMoreFailed={loadMoreFailed}
                onLoadMore={loadMore}
              />
            )}
            {liveDeleteEntry !== null && (
              <DeleteThreadDialog
                open={deleteOpen}
                threadId={liveDeleteEntry.remoteId}
                threadTitle={liveDeleteEntry.title ?? t('thread.untitled')}
                onConfirm={confirmDelete}
                onOpenChange={setDeleteOpen}
                finalFocus={deleteFinalFocus}
              />
            )}
          </>
        )}
      </HistorySelection>
    </div>
  );
}

/** SB-10: "Show more", its loading rows or its error, under the last group (UXRD 6.8). */
function NextPage({
  isLoadingMore,
  loadMoreFailed,
  onLoadMore,
}: Omit<ThreadListPagination, 'hasMore'>) {
  const t = useTranslations('shell.list');
  if (isLoadingMore) {
    return (
      <div
        role="status"
        aria-label={t('loadingMore')}
        className="flex flex-col gap-1 px-2"
      >
        <span className="sr-only">{t('loadingMore')}</span>
        {MORE_SKELETON_ROW_WIDTHS.map((width) => (
          <div
            key={width}
            aria-hidden
            className="flex h-(--sidebar-row) items-center px-2"
          >
            <Skeleton className="h-4" style={{ width }} />
          </div>
        ))}
      </div>
    );
  }
  if (loadMoreFailed) {
    return (
      <div className="flex flex-col items-start gap-2 px-4 py-2 text-caption">
        <p role="alert">{t('loadMoreFailed')}</p>
        <Button
          data-load-more-retry=""
          variant="outline"
          size="sm"
          onClick={(event) => onLoadMore(clickSource(event))}
        >
          <RotateCwIcon aria-hidden />
          {t('retry')}
        </Button>
      </div>
    );
  }
  return <ShowMoreButton onLoadMore={onLoadMore} />;
}

/** "Show more": a click, or the button nearing the sidebar's visible edge, loads the next page. */
function ShowMoreButton({
  onLoadMore,
}: Pick<ThreadListPagination, 'onLoadMore'>) {
  const t = useTranslations('shell.list');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const loadOnView = useEffectEvent(() => onLoadMore('viewport'));

  useEffect(() => {
    const button = buttonRef.current;
    if (button === null) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) loadOnView();
      },
      {
        root: button.closest(SIDEBAR_SCROLL_SELECTOR),
        rootMargin: AUTO_LOAD_ROOT_MARGIN,
      },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="px-2 py-2">
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        className="w-full"
        onClick={(event) => onLoadMore(clickSource(event))}
      >
        {t.rich('showMore', {
          hidden: (chunks) => <span className="sr-only">{chunks}</span>,
        })}
      </Button>
    </div>
  );
}

function ListSkeleton() {
  const t = useTranslations('shell.list');
  return (
    <div
      role="status"
      aria-label={t('loading')}
      className="flex flex-col gap-1 px-2 pt-2"
    >
      <span className="sr-only">{t('loading')}</span>
      <div aria-hidden className="flex h-6 items-center px-2">
        <Skeleton className="h-3 w-20" />
      </div>
      {SKELETON_ROW_WIDTHS.map((width) => (
        <div
          key={width}
          aria-hidden
          className="flex h-(--sidebar-row) items-center px-2"
        >
          <Skeleton className="h-4" style={{ width }} />
        </div>
      ))}
    </div>
  );
}

/** Reads the runtime's thread list and ShellStatus, groups the threads by date and renders ThreadHistoryListView. */
export function ThreadHistoryList() {
  const logger = useLogger();
  const aui = useAui();
  const services = useShellServices();
  const pathname = useAppPath();
  // Deleting the open thread: the runtime leaves it, url-sync replaces the route with `/`, then focus follows
  // the "New chat" pointer rule (UXRD 7.4).
  const focusOnRoot = useRef(false);
  const threadItems = useAuiState((s) => s.threads.threadItems);
  const isLoading = useAuiState((s) => s.threads.isLoading);
  const loadError = useAuiState((s) => s.threads.loadError);
  const mainThreadId = useAuiState((s) => s.threads.mainThreadId);
  const hasMore = useAuiState((s) => s.threads.hasMore);
  const isLoadingMore = useAuiState((s) => s.threads.isLoadingMore);
  const loadMoreFailed = useShellStatus((s) => s.loadMoreFailed);
  const activityAt = useShellStatus((s) => s.activityAt);
  const titleWaiting = useShellStatus((s) => s.titleWaiting);
  // The beside conversation while its tab is selected and the panel shown: on screen as the main one is
  // (feed-widgets design-beside.md, C3 «живой ответ»).
  const besideThreadId = useStore(services.panel, (s) => {
    const tab = selectedTabOf(s);
    return s.open && tab?.kind === 'beside' ? tab.threadId : null;
  });
  const besideInPanel = useStore(
    services.panel,
    (s) => besideTabOf(s)?.threadId ?? null,
  );
  const savedLevels = useShellStatus((s) => s.savedLevels);
  const access = useAccess();
  const defaultLevel = useStore(
    services.currentUser,
    (s) => s.user?.notificationLevel ?? null,
  );
  const assistantThreadId = useStore(
    services.currentUser,
    (s) => s.user?.assistant.threadId ?? null,
  );
  const permission = useStore(services.notifications, (s) => s.permission);
  const t = useTranslations('shell.thread');
  const enableNotifications = useEnableNotifications();
  const now = useNow();

  const { entries, listedLevels } = useMemo(
    () =>
      listEntriesOf({
        items: threadItems,
        activityAt,
        savedLevels,
        shown: access,
        assistantThreadId,
        createdCustom: services.listAdapter.createdCustom,
        now,
      }),
    [
      threadItems,
      activityAt,
      now,
      services,
      savedLevels,
      access,
      assistantThreadId,
    ],
  );
  const pinned = useStore(services.places, (s) => s.pinned);
  const placedSections = useStore(services.places, (s) => s.sections);
  const groups = useMemo(
    () => groupThreads(entries, { pinned, sections: placedSections }, now),
    [entries, pinned, placedSections, now],
  );
  // The skeleton covers the first load and a retry after an error; a later reload keeps the list on screen.
  const hasError = loadError !== undefined && loadError !== null;
  const [listShown, setListShown] = useState(false);
  if (!isLoading && !hasError && !listShown) setListShown(true);
  if (hasError && listShown) setListShown(false);

  // Page 1 is re-read only while no later page was loaded after it: reload() drops pages 2+ (history-organisation KD-1).
  const onePageLoaded = !useStore(services.places, (s) => s.nextPageLoaded);
  useEffect(() => {
    if (!onePageLoaded) return;
    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        !aui.threads.getState().isLoading
      )
        void aui.threads.reload();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [aui, onePageLoaded]);

  // Page 1 carries each row's state (improvements KD-5): a conversation's state, row or deletion re-reads it — a new
  // conversation, a reply started or finished, a question asked — on the same terms as coming back to the tab
  // (live-feed design-web.md, KD-1). A deletion in this tab comes back from the server like any other.
  const reads = useMemo(
    () =>
      createCoalescedRunner(() => aui.threads.reload(), {
        minIntervalMs: TREE_RELOAD_INTERVAL_MS,
      }),
    [aui],
  );
  useEffect(() => () => reads.cancel(), [reads]);
  useEffect(() => {
    if (!onePageLoaded) return;
    return services.live.onChange(
      { kinds: ['state', 'summary', 'deleted'] },
      () => void reads.request(),
    );
  }, [services, reads, onePageLoaded]);
  const requestRead = useEffectEvent(() => {
    if (onePageLoaded) void reads.request();
  });
  // Leaving a conversation takes its "new answer" off the row only once page 1 is read again (KD-5).
  const previousMainThread = useRef(mainThreadId);
  useEffect(() => {
    if (previousMainThread.current === mainThreadId) return;
    previousMainThread.current = mainThreadId;
    requestRead();
  }, [mainThreadId]);
  // A branch from "Ask aside" has no message yet, so no live change announces it (KD-5). The list may be off screen
  // while the panel folds the sidebar, so the check also runs when it mounts again.
  const isUnlisted = useEffectEvent(
    (threadId: string) => !entries.some((entry) => entry.remoteId === threadId),
  );
  useEffect(() => {
    if (besideInPanel !== null && isUnlisted(besideInPanel)) requestRead();
  }, [besideInPanel]);

  useEffect(() => {
    if (!focusOnRoot.current || pathname !== '/') return;
    focusOnRoot.current = false;
    focusAfterNewChat(logger);
  }, [pathname, logger]);

  // Flow 3: the fork opens like any conversation by its address, and its row joins the list there (KD-8).
  const openBranch = useOpenBranch();
  const fork = (entry: ThreadListEntry): void => {
    if (entry.remoteId !== undefined) void openBranch(entry.remoteId);
  };
  // feed-widgets FW-12 (design-beside.md, KD-4): the panel of the conversation on screen takes it beside; nothing else
  // in the list changes.
  const openBeside = (
    entry: ThreadListEntry,
    opener: HTMLElement | null,
  ): void => {
    if (entry.remoteId === undefined) return;
    const { panel } = services;
    panel.open(
      panel.getState().threadId,
      { kind: 'beside', threadId: entry.remoteId },
      opener,
    );
  };

  // Flow 5 of live-feed design-web.md: after 204 the row takes the level; an error keeps the old mark and shows MC-9.
  const chooseLevel = async (
    entry: ThreadListEntry,
    level: NotificationLevel | null,
  ): Promise<void> => {
    const remoteId = entry.remoteId;
    if (remoteId === undefined) return;
    try {
      await services.apiClient.setNotificationLevel(remoteId, level);
      logger.info('thread notification level saved', {
        threadId: remoteId,
        level,
      });
      services.status.getState().saveLevel(remoteId, {
        level,
        listed: listedLevels.get(entry.id) ?? null,
      });
    } catch (error) {
      logger.error('thread notification level save failed', {
        threadId: remoteId,
        level,
        ...describeApiError(error),
      });
      toast.error(t('notificationsFailed'));
    }
  };

  const places = useMemo(
    (): ListPlaceActions => ({
      place: services.places.place,
      createSectionWith: services.places.createSectionWith,
      renameSection: services.places.renameSection,
      deleteSection: services.places.deleteSection,
      moveSection: async (section, to) => {
        const moved = await services.places.moveSection(section.id, to);
        if (moved)
          services.announcer
            .getState()
            .announce('announce.sectionMoved', { name: section.name });
        return moved;
      },
    }),
    [services],
  );

  const restoreFromArchive = useRestoreFromArchive();
  const unarchiveThread = useUnarchiveThread();
  const archiveThread = useArchiveThread();
  const archiving = useMemo(
    (): ListArchiving => ({
      archive: archiveThread,
      restore: restoreFromArchive,
    }),
    [archiveThread, restoreFromArchive],
  );

  // The conversation open in the main area or beside it: its row shows no "new answer" (KD-5).
  const isOnScreen = (entry: ThreadListEntry): boolean =>
    entry.id === mainThreadId ||
    (entry.remoteId !== undefined && entry.remoteId === besideThreadId);
  const marksOf = (entry: ThreadListEntry) =>
    markItemsOf({
      state: entry.state,
      answered: entry.answered,
      onScreen: isOnScreen(entry),
    });

  // read-marks Flow 1: the live `summary` of the mark re-reads the list; a refusal leaves the row as it was.
  const markEntry = async (
    entry: ThreadListEntry,
    mark: Mark,
  ): Promise<boolean> => {
    const remoteId = entry.remoteId;
    if (remoteId === undefined) return false;
    try {
      if (mark === 'read') await services.apiClient.markSeen(remoteId);
      else await services.apiClient.markUnread(remoteId);
      logger.info('[web-shell] thread mark saved', {
        threadId: remoteId,
        mark,
      });
      return true;
    } catch (error) {
      logger.error('[web-shell] thread mark failed', {
        threadId: remoteId,
        mark,
        ...describeApiError(error),
      });
      return false;
    }
  };

  const markFromMenu = async (
    entry: ThreadListEntry,
    mark: Mark,
  ): Promise<void> => {
    if (!(await markEntry(entry, mark))) toast.error(t('markFailed'));
  };

  // read-marks Flow 3: the new title comes with the live `summary`. A title the user set meanwhile (409) is in the
  // list once page 1 is read again, and the row's menu drops the item.
  const updateTitle = async (entry: ThreadListEntry): Promise<void> => {
    const remoteId = entry.remoteId;
    if (remoteId === undefined) return;
    const notice = toast.loading(t('titleUpdating'));
    try {
      await services.apiClient.regenerateTitle(remoteId);
      toast.dismiss(notice);
      logger.info('[web-shell] thread title updated', {
        threadId: remoteId,
      });
    } catch (error) {
      logger.error('[web-shell] thread title update failed', {
        threadId: remoteId,
        ...describeApiError(error),
      });
      toast.error(t('titleFailed'), { id: notice });
      const setByHand =
        isApiRequestError(error) && error.code === 'TITLE_SET_BY_HAND';
      if (setByHand && onePageLoaded) void reads.request();
    }
  };

  // The library's item: its `delete()` returns the list adapter's promise (typed `void`), which settles once the server
  // has answered; a refusal shows the row again.
  const deleteEntry = async (entry: ThreadListEntry): Promise<boolean> => {
    if (entry.id === mainThreadId) focusOnRoot.current = true;
    try {
      // oxlint-disable-next-line typescript/await-thenable
      await aui.threads.item({ id: entry.id }).delete();
      return true;
    } catch (error) {
      // A failed DELETE is already reported by the list adapter (toast, rollback, log).
      if (!isApiRequestError(error)) {
        logger.error('[web-shell] thread delete failed', {
          threadId: entry.id,
          ...describeApiError(error),
        });
      }
      return false;
    }
  };

  // read-marks KD-7: each row goes the way of its menu's action; the adapter keeps quiet and the panel reports once.
  const quietly = (entry: ThreadListEntry): void => {
    if (entry.remoteId !== undefined)
      services.listAdapter.quiet(entry.remoteId);
  };
  const selectionActions: SelectionActions = {
    marksOf,
    archive: (entries) =>
      eachOf(entries, (entry) => {
        quietly(entry);
        return archiveThread(entry);
      }),
    restore: async (entries) => {
      const restored = await eachOf(entries, async (entry) =>
        entry.remoteId === undefined
          ? false
          : await unarchiveThread(entry.remoteId),
      );
      // Only the server knows where the conversations return (KD-2); a failed read shows the list's own error.
      if (restored.length > 0) await aui.threads.reload();
      return restored;
    },
    delete: async (entries) =>
      entries.length -
      (
        await eachOf(entries, (entry) => {
          quietly(entry);
          return deleteEntry(entry);
        })
      ).length,
    mark: async (entries, mark) =>
      entries.length -
      (await eachOf(entries, (entry) => markEntry(entry, mark))).length,
  };

  const state: ThreadHistoryListState =
    isLoading && !listShown
      ? { kind: 'loading' }
      : hasError
        ? { kind: 'error', onRetry: () => void aui.threads.reload() }
        : { kind: 'ready', groups };

  return (
    <ThreadHistoryListView
      state={state}
      pagination={{
        hasMore,
        isLoadingMore,
        loadMoreFailed,
        // A failed page: the runtime logs it, the list adapter sets loadMoreFailed for SB-10 Error.
        onLoadMore: () => void aui.threads.loadMore(),
      }}
      places={places}
      archiving={archiving}
      openThreadId={mainThreadId}
      onDelete={(entry) => void deleteEntry(entry)}
      selectionActions={selectionActions}
      renderItem={(entry, row) => (
        <ThreadHistoryItem
          key={entry.id}
          entry={entry}
          state={shownState(entry.state, { onScreen: isOnScreen(entry) })}
          isActive={entry.id === mainThreadId}
          titlePending={
            entry.remoteId !== undefined &&
            titleWaiting[entry.remoteId] === true
          }
          // A failed PATCH: the list adapter shows the toast, the runtime rolls the title back and logs the rejection.
          onRename={(title) => aui.threads.item({ id: entry.id }).rename(title)}
          onRequestDelete={row.onRequestDelete}
          onFork={() => fork(entry)}
          onOpenBeside={(opener) => openBeside(entry, opener)}
          onArchive={row.onArchive}
          notifications={{
            defaultLevel,
            permission,
            onChoose: (level) => void chooseLevel(entry, level),
            onEnable: () => void enableNotifications(),
          }}
          place={row.place}
          dragged={row.dragged}
          marks={marksOf(entry)}
          onMark={(mark) => void markFromMenu(entry, mark)}
          onUpdateTitle={() => void updateTitle(entry)}
          selection={row.selection}
        />
      )}
    />
  );
}
