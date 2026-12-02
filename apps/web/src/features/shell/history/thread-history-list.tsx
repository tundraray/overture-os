'use client';

import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { useAui, useAuiState } from '@assistant-ui/react';
import {
  ConversationStateSchema,
  NotificationLevelSchema,
  type ConversationState,
  type NotificationLevel,
  type ThreadPlaceRequest,
} from '@overture-os/contracts';
import { useStore } from 'zustand';
import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/features/shell/use-now';
import { focusAfterNewChat, focusShellTarget } from '@/lib/focus';
import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import { asideTabOf } from '@/features/shell/workspace/panel-store';
import { logger } from '@/lib/logger';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import {
  entryActivityAt,
  groupThreads,
  type ThreadGroup,
  type ThreadListEntry,
} from '@/features/shell/history/group-threads';
import { rowLevel } from '@/features/shell/shell-status-store';
import { DeleteThreadDialog } from './delete-thread-dialog';
import {
  THREAD_ACTIONS_ATTRIBUTE,
  THREAD_LINK_ATTRIBUTE,
  THREAD_ROW_ATTRIBUTE,
  ThreadHistoryItem,
  type RowPlace,
} from './thread-history-item';
import type { PlacesStore, SectionMove } from './places-store';
import {
  SECTION_ACTIONS_ATTRIBUTE,
  SectionHeader,
  type SectionHeaderProps,
} from './section-header';
import { ThreadTitleField } from '../thread-title-field';
import { useShellServices, useShellStatus } from '../shell-actions';
import { useEnableNotifications } from '../notifications/use-enable-notifications';
import { useOpenBranch } from '../workspace/use-open-branch';
import { useRestoreFromArchive } from './use-restore-from-archive';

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
};

/**
 * The archive of a row and the return from it (KD-2): `archive` resolves false when the server refused (the library
 * shows the row again and the adapter reports MC-5); `restore` re-reads page 1 and resolves false on a refusal.
 */
export type ListArchiving = {
  archive: (entry: ThreadListEntry) => Promise<boolean>;
  restore: (remoteId: string) => Promise<boolean>;
};

/** The places store's actions as the list calls them; moving a section also announces MC-3. */
export type ListPlaceActions = Pick<
  PlacesStore,
  'place' | 'createSectionWith' | 'renameSection' | 'deleteSection'
> & {
  moveSection: (
    section: { id: string; name: string },
    move: SectionMove,
  ) => Promise<boolean>;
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
};

const THREAD_LINK_SELECTOR = `a[${THREAD_LINK_ATTRIBUTE}]`;

/** The stops of the list in focus order that the section deletion's focus may land on. */
const LIST_STOP_SELECTOR = `${THREAD_LINK_SELECTOR}, [${SECTION_ACTIONS_ATTRIBUTE}]`;

/** SB-03 "New chat": the only control inside the sidebar with this shortcut. */
const SIDEBAR_NEW_CHAT_SELECTOR =
  '[data-slot="sidebar"] [aria-keyshortcuts="Control+Shift+O Meta+Shift+O"]';

function rowsOf(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(`[${THREAD_ROW_ATTRIBUTE}]`),
  );
}

const isRowOf = (threadId: string) => (row: HTMLElement) =>
  row.getAttribute(THREAD_ROW_ATTRIBUTE) === threadId;

/**
 * UXRD 7.4, deleting a thread that is not open: the next thread link, else the previous one, else SB-03.
 * Read before the row leaves the list.
 */
function focusTargetAfterRemoval(
  root: HTMLElement,
  threadId: string,
): HTMLElement | null {
  const rows = rowsOf(root);
  const index = rows.findIndex(isRowOf(threadId));
  const neighbours =
    index === -1
      ? []
      : [...rows.slice(index + 1), ...rows.slice(0, index).reverse()];
  for (const row of neighbours) {
    const link = row.querySelector<HTMLElement>(THREAD_LINK_SELECTOR);
    if (link !== null) return link;
  }
  return root.ownerDocument.querySelector<HTMLElement>(
    SIDEBAR_NEW_CHAT_SELECTOR,
  );
}

function linkOfRow(root: HTMLElement, entryId: string): HTMLElement | null {
  return (
    rowsOf(root)
      .find(isRowOf(entryId))
      ?.querySelector<HTMLElement>(THREAD_LINK_SELECTOR) ?? null
  );
}

function sectionActionsOf(
  root: HTMLElement,
  sectionId: string,
): HTMLElement | null {
  return (
    Array.from(
      root.querySelectorAll<HTMLElement>(`[${SECTION_ACTIONS_ATTRIBUTE}]`),
    ).find(
      (button) => button.getAttribute(SECTION_ACTIONS_ATTRIBUTE) === sectionId,
    ) ?? null
  );
}

/** Whether a group is where a place request puts the conversation. */
const isPlaceOf =
  (request: ThreadPlaceRequest) =>
  (group: ThreadGroup): boolean => {
    if (request.place === 'pinned') return group.kind === 'pinned';
    if (request.place === 'dates') return group.kind === 'date';
    return group.kind === 'section' && group.section.id === request.sectionId;
  };

/** A conversation whose link takes focus once it is drawn in a group `into` accepts (UXRD, «Фокус после действий»). */
type FocusWhenPlaced = {
  entryId: string;
  into: (group: ThreadGroup) => boolean;
};

/** A section asked to be deleted, and where focus goes once the MC-4 dialog closes. */
type SectionDeletion = {
  section: { id: string; name: string };
  /** The conversation first in the section: its link in the date groups takes focus after the deletion. */
  firstEntryId: string | null;
  /** The list's next stop after an empty section. */
  next: HTMLElement | null;
  deleted: boolean;
};

/** The SB-07 «⋯» of a row: DLG-01 returns focus there when cancelled. */
function actionsButtonOf(
  root: HTMLElement,
  threadId: string,
): HTMLElement | null {
  return (
    rowsOf(root)
      .find(isRowOf(threadId))
      ?.querySelector<HTMLElement>(`[${THREAD_ACTIONS_ATTRIBUTE}]`) ?? null
  );
}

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

/** How long the archive notice with "Restore" stays (HO-05: as long as an error notice). */
const ARCHIVE_NOTICE_MS = 6000;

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

/** `custom` is the library's untyped bag: a value that is not a known state shows no mark. */
function conversationStateOf(value: unknown): ConversationState | null {
  const parsed = ConversationStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The same bag's level; `null` is "Default", which `toRemoteMetadata` puts for every read row. */
function listedLevelOf(value: unknown): NotificationLevel | null {
  const parsed = NotificationLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The mark a row shows (improvements KD-5): a conversation on screen — the open one or the side chat's branch —
 * never lights "new answer" or "failed", since the employee sees that answer as it comes.
 */
function shownState(
  state: ConversationState | null,
  { onScreen }: { onScreen: boolean },
): ConversationState | null {
  if (onScreen && (state === 'new_answer' || state === 'failed')) return null;
  return state;
}

/** ↑/↓ — previous/next thread link across group boundaries, Home/End — first/last; other keys are left alone. */
function moveFocusBetweenLinks(event: KeyboardEvent<HTMLElement>): void {
  const target = event.target;
  if (
    !(target instanceof HTMLAnchorElement) ||
    !target.matches(THREAD_LINK_SELECTOR)
  )
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLAnchorElement>(
      THREAD_LINK_SELECTOR,
    ),
  );
  const index = links.indexOf(target);
  const last = links.length - 1;
  const nextIndex = {
    ArrowDown: Math.min(index + 1, last),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: last,
  }[event.key];
  if (nextIndex === undefined) return;
  event.preventDefault();
  links[nextIndex]?.focus();
}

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
}: ThreadHistoryListViewProps) {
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
  // HO-02 "New section": the conversation the field's section is made for.
  const [newSectionFor, setNewSectionFor] = useState<ThreadListEntry | null>(
    null,
  );
  const focusWhenPlaced = useRef<FocusWhenPlaced | null>(null);
  // The deletion outlives `sectionDeleteOpen` so the dialog keeps its text through the exit animation.
  const [sectionDeletion, setSectionDeletion] =
    useState<SectionDeletion | null>(null);
  const [sectionDeleteOpen, setSectionDeleteOpen] = useState(false);
  // Read by the dialog as it closes, when the list is already redrawn: the deleted section's first conversation,
  // the next stop after an empty one, or «⋯» of the section when it stays.
  const sectionDeletionRef = useRef<SectionDeletion | null>(null);
  const sectionDeleteFocus = useMemo(
    () => ({
      get current(): HTMLElement | null {
        const deletion = sectionDeletionRef.current;
        const root = rootRef.current;
        if (deletion === null || root === null) return null;
        if (!deletion.deleted)
          return sectionActionsOf(root, deletion.section.id);
        return deletion.firstEntryId === null
          ? deletion.next
          : linkOfRow(root, deletion.firstEntryId);
      },
    }),
    [],
  );

  // An archived conversation's neighbour (or the composer) takes focus once its row has left the list (HO-05).
  const focusWhenArchived = useRef<{
    entryId: string;
    focus: () => void;
  } | null>(null);
  // "Restore" in the notice: the returned row's link takes focus once page 1 is drawn again, else the first link.
  const [restoredEntry, setRestoredEntry] = useState<string | null>(null);

  useEffect(() => {
    const pending = focusWhenArchived.current;
    if (pending === null || state.kind !== 'ready') return;
    if (entryIdsOf(state).has(pending.entryId)) return;
    focusWhenArchived.current = null;
    pending.focus();
  }, [state]);

  useEffect(() => {
    const root = rootRef.current;
    if (restoredEntry === null || state.kind !== 'ready' || root === null)
      return;
    setRestoredEntry(null);
    (
      linkOfRow(root, restoredEntry) ??
      root.querySelector<HTMLElement>(THREAD_LINK_SELECTOR)
    )?.focus();
  }, [restoredEntry, state]);

  // A conversation placed from its menu: its link takes focus once it is drawn at its new place.
  useEffect(() => {
    const pending = focusWhenPlaced.current;
    const root = rootRef.current;
    if (pending === null || state.kind !== 'ready' || root === null) return;
    const group = state.groups.find((candidate) =>
      candidate.entries.some((entry) => entry.id === pending.entryId),
    );
    if (group === undefined || !pending.into(group)) return;
    focusWhenPlaced.current = null;
    linkOfRow(root, pending.entryId)?.focus();
  }, [state]);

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
        : focusTargetAfterRemoval(root, pendingDelete.id);
    onDelete(pendingDelete);
  };

  // A reply may start or finish while the dialog is open: the A-4 paragraph follows the live entry.
  const liveDeleteEntry =
    pendingDelete !== null && state.kind === 'ready'
      ? (state.groups
          .flatMap((group) => group.entries)
          .find((entry) => entry.id === pendingDelete.id) ?? pendingDelete)
      : pendingDelete;
  const sections =
    state.kind === 'ready'
      ? state.groups.flatMap((group) =>
          group.kind === 'section' ? [group.section] : [],
        )
      : [];

  const placeWithFocus = async (
    entry: ThreadListEntry,
    request: ThreadPlaceRequest,
  ): Promise<void> => {
    if (entry.remoteId === undefined) return;
    focusWhenPlaced.current = { entryId: entry.id, into: isPlaceOf(request) };
    if (!(await places.place(entry.remoteId, request)))
      focusWhenPlaced.current = null;
  };

  const createSectionWith = async (
    entry: ThreadListEntry,
    name: string,
  ): Promise<void> => {
    setNewSectionFor(null);
    if (entry.remoteId === undefined) return;
    const before = new Set(sections.map((section) => section.id));
    focusWhenPlaced.current = {
      entryId: entry.id,
      into: (group) =>
        group.kind === 'section' && !before.has(group.section.id),
    };
    if (!(await places.createSectionWith(entry.remoteId, name)))
      focusWhenPlaced.current = null;
  };

  const cancelNewSection = (entry: ThreadListEntry): void => {
    setNewSectionFor(null);
    const root = rootRef.current;
    if (root !== null) actionsButtonOf(root, entry.id)?.focus();
  };

  const requestSectionDelete = (
    group: Extract<ThreadGroup, { kind: 'section' }>,
  ): void => {
    const root = rootRef.current;
    const own = root === null ? null : sectionActionsOf(root, group.section.id);
    const stops =
      root === null
        ? []
        : Array.from(root.querySelectorAll<HTMLElement>(LIST_STOP_SELECTOR));
    const deletion: SectionDeletion = {
      section: group.section,
      firstEntryId: group.entries[0]?.id ?? null,
      next: own === null ? null : (stops[stops.indexOf(own) + 1] ?? null),
      deleted: false,
    };
    sectionDeletionRef.current = deletion;
    setSectionDeletion(deletion);
    setSectionDeleteOpen(true);
  };

  const restore = async (entry: ThreadListEntry): Promise<void> => {
    if (entry.remoteId === undefined) return;
    if (await archiving.restore(entry.remoteId)) setRestoredEntry(entry.id);
  };

  // UXRD, «Фокус после действий»: the open conversation keeps the screen, so focus goes to its composer; any other
  // hands it to a neighbour picked before its row leaves.
  const archive = async (entry: ThreadListEntry): Promise<void> => {
    const root = rootRef.current;
    const neighbour =
      entry.id === openThreadId || root === null
        ? null
        : focusTargetAfterRemoval(root, entry.id);
    focusWhenArchived.current = {
      entryId: entry.id,
      focus: () =>
        entry.id === openThreadId
          ? focusShellTarget('composer')
          : neighbour?.focus(),
    };
    if (!(await archiving.archive(entry))) return;
    toast(
      t('thread.archived', { title: entry.title ?? t('thread.untitled') }),
      {
        duration: ARCHIVE_NOTICE_MS,
        action: {
          label: t('thread.restore'),
          onClick: () => void restore(entry),
        },
      },
    );
  };

  const renderRow = (entry: ThreadListEntry, group: ThreadGroup): ReactNode =>
    renderItem(entry, {
      onRequestDelete: () => requestDelete(entry),
      onArchive: () => void archive(entry),
      place: {
        pinned: group.kind === 'pinned',
        sectionId: group.kind === 'section' ? group.section.id : null,
        sections,
        onPlace: (request) => void placeWithFocus(entry, request),
        onNewSection: () => setNewSectionFor(entry),
      },
    });

  const groups = state.kind === 'ready' ? state.groups : [];
  // The new section's field closes the block of sections, before the date groups.
  const fieldAt = groups.findIndex((group) => group.kind === 'date');
  const newSectionField =
    newSectionFor === null ? null : (
      <div className="px-2 pt-3">
        <ThreadTitleField
          label={t('section.nameLabel')}
          initialTitle={t('section.newName')}
          requiredText={t('section.nameRequired')}
          creating
          onSave={(name) => void createSectionWith(newSectionFor, name)}
          onCancel={() => cancelNewSection(newSectionFor)}
        />
      </div>
    );

  return (
    <div
      ref={rootRef}
      className="flex flex-col"
      onKeyDown={moveFocusBetweenLinks}
    >
      {state.kind === 'loading' && <ListSkeleton />}
      {state.kind === 'error' && (
        <div className="flex flex-col items-start gap-2 px-4 py-2 text-xs">
          <p role="alert">{t('list.loadFailed')}</p>
          <Button
            data-list-retry=""
            variant="outline"
            size="sm"
            onClick={(event) => {
              retryHadFocus.current =
                document.activeElement === event.currentTarget;
              state.onRetry();
            }}
          >
            <RotateCwIcon aria-hidden />
            {t('list.retry')}
          </Button>
        </div>
      )}
      {state.kind === 'ready' && state.groups.length === 0 && (
        <div className="px-4 py-2 text-xs">
          <p className="text-sidebar-foreground">{t('list.empty')}</p>
          <p className="text-muted-foreground">{t('list.emptyHint')}</p>
        </div>
      )}
      {groups.map((group, index) => (
        <ListGroup
          key={
            group.kind === 'section'
              ? `section:${group.section.id}`
              : group.kind === 'date'
                ? `date:${group.key}`
                : 'pinned'
          }
          group={group}
          before={index === fieldAt ? newSectionField : null}
          renderItem={(entry) => renderRow(entry, group)}
          section={
            group.kind === 'section'
              ? {
                  first: sections[0]?.id === group.section.id,
                  last: sections.at(-1)?.id === group.section.id,
                  onRename: (name) =>
                    places.renameSection(group.section.id, name),
                  onMove: (move) => places.moveSection(group.section, move),
                  onRequestDelete: () => requestSectionDelete(group),
                }
              : null
          }
        />
      ))}
      {fieldAt === -1 && newSectionField}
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
      {sectionDeletion !== null && (
        <ConfirmDialog
          open={sectionDeleteOpen}
          onOpenChange={setSectionDeleteOpen}
          title={t('section.deleteTitle')}
          body={t('section.deleteBody', {
            name: sectionDeletion.section.name,
          })}
          confirmLabel={t('section.deleteConfirm')}
          // The store reports a refusal itself (MC-6) and never rejects: the dialog closes either way.
          onConfirm={async () => {
            const deleted = await places.deleteSection(
              sectionDeletion.section.id,
            );
            sectionDeletionRef.current = { ...sectionDeletion, deleted };
          }}
          logEvent="history: section delete"
          returnFocus={sectionDeleteFocus}
        />
      )}
    </div>
  );
}

type SectionControls = Pick<
  SectionHeaderProps,
  'first' | 'last' | 'onRename' | 'onMove' | 'onRequestDelete'
>;

/** One group of the list: a date group or the pinned ones under their label, a section under its header (HO-01, HO-02). */
function ListGroup({
  group,
  before,
  renderItem,
  section,
}: {
  group: ThreadGroup;
  /** The new section's field, standing just before this group. */
  before: ReactNode;
  renderItem: (entry: ThreadListEntry) => ReactNode;
  section: SectionControls | null;
}) {
  const t = useTranslations('shell');
  const headingId = useId();
  return (
    <>
      {before}
      <SidebarGroup className="gap-1 pt-3 pb-0 first:pt-2">
        {group.kind === 'section' && section !== null ? (
          <SectionHeader
            section={group.section}
            headingId={headingId}
            {...section}
          />
        ) : (
          <SidebarGroupLabel id={headingId} render={<h2 />}>
            {group.kind === 'date'
              ? t(`dateGroup.${group.key}`)
              : t('list.pinned')}
          </SidebarGroupLabel>
        )}
        {group.entries.length === 0 ? (
          <p className="flex h-(--sidebar-row) items-center px-2 text-xs text-subtle-foreground">
            {t('section.empty')}
          </p>
        ) : (
          <SidebarMenu aria-labelledby={headingId}>
            {group.entries.map(renderItem)}
          </SidebarMenu>
        )}
      </SidebarGroup>
    </>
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
      <div className="flex flex-col items-start gap-2 px-4 py-2 text-xs">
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
  const aui = useAui();
  const services = useShellServices();
  const pathname = usePathname();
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
  // The branch on the side chat's tab of the conversation on screen (KD-5).
  const asideBranchId = useStore(
    services.panel,
    (s) => asideTabOf(s)?.branchId ?? null,
  );
  const savedLevels = useShellStatus((s) => s.savedLevels);
  const defaultLevel = useStore(
    services.currentUser,
    (s) => s.user?.notificationLevel ?? null,
  );
  const permission = useStore(services.notifications, (s) => s.permission);
  const t = useTranslations('shell.thread');
  const enableNotifications = useEnableNotifications();
  const now = useNow();

  // The level each row is listed with, by item id: a save from the menu remembers it (KD-7).
  const { entries, listedLevels } = useMemo(() => {
    const listed = new Map<string, NotificationLevel | null>();
    const rows = threadItems.flatMap((item): ThreadListEntry[] => {
      if (item.status !== 'regular') return [];
      // `toRemoteMetadata` puts both flags in `custom`; a thread made in this tab has them from its create.
      const custom =
        item.custom ??
        (item.remoteId === undefined
          ? undefined
          : services.listAdapter.createdCustom(item.remoteId));
      // An archived conversation is not listed (KD-2), even while it is open.
      if (typeof custom?.archivedAt === 'string') return [];
      const listedLevel = listedLevelOf(custom?.notificationLevel);
      listed.set(item.id, listedLevel);
      return [
        {
          id: item.id,
          remoteId: item.remoteId,
          title: item.title,
          activityAt: entryActivityAt(
            {
              lastMessageAt: item.lastMessageAt,
              activityAt: activityAt[item.id],
            },
            now,
          ),
          forkable: custom?.forkable === true,
          forked: custom?.forked === true,
          state: conversationStateOf(custom?.state),
          notificationLevel: rowLevel(
            listedLevel,
            item.remoteId === undefined
              ? undefined
              : savedLevels[item.remoteId],
          ),
        },
      ];
    });
    return { entries: rows, listedLevels: listed };
  }, [threadItems, activityAt, now, services, savedLevels]);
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
  // A side chat's branch has no message yet, so no live change announces it (KD-5). The list may be off screen
  // while the panel folds the sidebar, so the check also runs when it mounts again.
  const isUnlisted = useEffectEvent(
    (threadId: string) => !entries.some((entry) => entry.remoteId === threadId),
  );
  useEffect(() => {
    if (asideBranchId !== null && isUnlisted(asideBranchId)) requestRead();
  }, [asideBranchId]);

  useEffect(() => {
    if (!focusOnRoot.current || pathname !== '/') return;
    focusOnRoot.current = false;
    focusAfterNewChat();
  }, [pathname]);

  // Flow 3: the fork opens like any conversation by its address, and its row joins the list there (KD-8).
  const openBranch = useOpenBranch();
  const fork = (entry: ThreadListEntry): void => {
    if (entry.remoteId !== undefined) void openBranch(entry.remoteId);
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
      moveSection: async (section, move) => {
        const moved = await services.places.moveSection(section.id, move);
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
  const archiving = useMemo(
    (): ListArchiving => ({
      archive: async (entry) => {
        // The library's item runtime: `updateCustom` resolves once the server has answered (KD-2).
        const item = aui.threads
          .item({ id: entry.id })
          .__internal_getRuntime?.();
        if (item === undefined) {
          logger.error(
            '[web-shell] thread archive unavailable: no item runtime',
            { threadId: entry.id },
          );
          return false;
        }
        const custom =
          item.getState().custom ??
          (entry.remoteId === undefined
            ? undefined
            : services.listAdapter.createdCustom(entry.remoteId));
        try {
          await item.updateCustom({
            ...custom,
            archivedAt: new Date().toISOString(),
          });
          return true;
        } catch (error) {
          // A refused archive is already reported by the list adapter (MC-5, log); the library shows the row again.
          if (!isApiRequestError(error))
            logger.error('[web-shell] thread archive failed', {
              threadId: entry.id,
              ...describeApiError(error),
            });
          return false;
        }
      },
      restore: restoreFromArchive,
    }),
    [aui, services, restoreFromArchive],
  );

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
      onDelete={(entry) => {
        if (entry.id === mainThreadId) focusOnRoot.current = true;
        // The store-level `delete()` returns nothing; the item runtime's promise tells a finished deletion.
        const item = aui.threads
          .item({ id: entry.id })
          .__internal_getRuntime?.();
        if (item === undefined) {
          logger.error(
            '[web-shell] thread delete unavailable: no item runtime',
            { threadId: entry.id },
          );
          return;
        }
        item.delete().catch((error: unknown) => {
          // A failed DELETE is already reported by the list adapter (toast, rollback, log).
          if (!isApiRequestError(error)) {
            logger.error('[web-shell] thread delete failed', {
              threadId: entry.id,
              ...describeApiError(error),
            });
          }
        });
      }}
      renderItem={(entry, row) => (
        <ThreadHistoryItem
          key={entry.id}
          entry={entry}
          state={shownState(entry.state, {
            onScreen:
              entry.id === mainThreadId ||
              (entry.remoteId !== undefined &&
                entry.remoteId === asideBranchId),
          })}
          isActive={entry.id === mainThreadId}
          titlePending={
            entry.remoteId !== undefined &&
            titleWaiting[entry.remoteId] === true
          }
          // A failed PATCH: the list adapter shows the toast, the runtime rolls the title back and logs the rejection.
          onRename={(title) => aui.threads.item({ id: entry.id }).rename(title)}
          onRequestDelete={row.onRequestDelete}
          onFork={() => fork(entry)}
          onArchive={row.onArchive}
          notifications={{
            defaultLevel,
            permission,
            onChoose: (level) => void chooseLevel(entry, level),
            onEnable: () => void enableNotifications(),
          }}
          place={row.place}
        />
      )}
    />
  );
}
