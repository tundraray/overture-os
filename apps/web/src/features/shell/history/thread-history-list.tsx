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
import type {
  ConversationState,
  NotificationLevel,
  ThreadPlaceRequest,
} from '@overture-os/contracts';
import { useStore } from 'zustand';
import { RotateCwIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/lib/shell/use-now';
import { focusAfterNewChat, focusShellTarget } from '@/lib/focus';
import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import { besideTabOf, selectedTabOf } from '@/lib/shell/panel-store';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import {
  groupThreads,
  type ThreadGroup,
  type ThreadListEntry,
} from '@/features/shell/history/group-threads';
import { listEntriesOf } from './list-entries';
import {
  actionsButtonOf,
  focusTargetAmong,
  focusTargetAfterRemoval,
  linkOfRow,
  rowsOf,
  THREAD_LINK_SELECTOR,
} from './list-rows';
import { SECTION_GROUP_ATTRIBUTE, useListDrag } from './use-list-drag';
import { type SectionGroup, useSectionDeletion } from './use-section-deletion';
import { DeleteThreadDialog } from '@/components/delete-thread-dialog';
import {
  THREAD_ROW_ATTRIBUTE,
  ThreadHistoryItem,
  type RowPlace,
  type RowSelection,
} from './thread-history-item';
import { SelectionBar, type SelectionActions } from './selection-bar';
import type { MessageRecipients } from './message-recipients';
import { SendToSelectedDialog } from './send-to-selected-dialog';
import { markItemsOf, type Mark } from './mark-items';
import type { PlacesStore } from './places-store';
import {
  SECTION_DROP_TARGET_ATTRIBUTE,
  SectionHeader,
  type SectionHeaderProps,
} from './section-header';
import { ThreadTitleField } from '@/components/thread-title-field';
import { SELECTED_TARGET } from '@/lib/shell/composer-seed';
import { useShellServices, useShellStatus } from '@/lib/shell/shell-services';
import { useEnableNotifications } from '@/lib/shell/use-enable-notifications';
import { useOpenBranch } from '@/features/chat/thread/use-open-branch';
import {
  useRestoreFromArchive,
  useUnarchiveThread,
} from '@/lib/shell/use-restore-from-archive';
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

/** The places store's actions as the list calls them; moving a section also announces MC-3. */
export type ListPlaceActions = Pick<
  PlacesStore,
  'place' | 'createSectionWith' | 'renameSection' | 'deleteSection'
> & {
  /** Puts the section at index `to` of the new order: a step from its menu or a drop (HO-04). */
  moveSection: (
    section: { id: string; name: string },
    to: number,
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
  /** The selection panel's actions (read-marks KD-7). */
  selectionActions: SelectionActions;
};

/** The selection of rows (read-marks KD-6): entry ids, and the last selected row where a Shift range starts. */
type Selection = { ids: ReadonlySet<string>; anchor: string | null };

const NO_SELECTION: Selection = { ids: new Set(), anchor: null };

/**
 * Ctrl/⌘-click or "Select" toggles the row; Shift-click adds the rows from the anchor to it in the list's order — the
 * order on screen — or toggles it when no anchor is left. A selected row becomes the anchor.
 */
function nextSelection(
  { ids, anchor }: Selection,
  entryId: string,
  mode: 'toggle' | 'range',
  order: readonly string[],
): Selection {
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(entryId);
  if (mode === 'range' && from !== -1 && to !== -1) {
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { ids: new Set([...ids, ...range]), anchor: entryId };
  }
  const next = new Set(ids);
  if (next.delete(entryId))
    return { ids: next, anchor: anchor === entryId ? null : anchor };
  next.add(entryId);
  return { ids: next, anchor: entryId };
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
 * The mark a row shows (improvements KD-5): a conversation on screen — the open one or the beside conversation —
 * never lights "new answer" or "failed", since the user sees that answer as it comes.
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
  selectionActions,
}: ThreadHistoryListViewProps) {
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
  // HO-02 "New section": the conversation the field's section is made for.
  const [newSectionFor, setNewSectionFor] = useState<ThreadListEntry | null>(
    null,
  );
  const focusWhenPlaced = useRef<FocusWhenPlaced | null>(null);
  const { requestSectionDelete, sectionDeleteDialog } = useSectionDeletion({
    rootRef,
    deleteSection: places.deleteSection,
  });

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
        openAmong ? focusShellTarget('composer') : neighbour?.focus(),
    };
  };

  const archive = async (entry: ThreadListEntry): Promise<void> => {
    focusAfterRemoval([entry]);
    if (!(await archiving.archive(entry))) return;
    showArchivedNotice(entry.title, () => void restore(entry));
  };

  const groups = state.kind === 'ready' ? state.groups : [];

  const [selection, setSelection] = useState(NO_SELECTION);
  const listed = groups.flatMap((group) => group.entries);
  // A row gone from the list — deleted, or archived on another device — leaves the selection.
  const selectedEntries = listed.filter((entry) => selection.ids.has(entry.id));
  if (state.kind === 'ready' && selectedEntries.length < selection.ids.size)
    setSelection({
      ids: new Set(selectedEntries.map((entry) => entry.id)),
      anchor: selectedEntries.some((entry) => entry.id === selection.anchor)
        ? selection.anchor
        : null,
    });
  const select = (entryId: string, mode: 'toggle' | 'range'): void =>
    setSelection((current) =>
      nextSelection(
        current,
        entryId,
        mode,
        listed.map((entry) => entry.id),
      ),
    );

  // The recipients of the open "Send message" dialog as they were at the press. Held here because the panel leaves with
  // the selection, while the dialog stays until it is closed.
  const [messaging, setMessaging] = useState<MessageRecipients | null>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const openMessageDialog = (selected: MessageRecipients): void => {
    composerSeed.open(SELECTED_TARGET);
    setMessaging(selected);
  };
  // The panel's button while the panel is there: a send takes the selection off and the panel with it.
  const focusAfterMessaging = (
    recipientIds: readonly string[],
  ): HTMLElement | null => {
    const root = rootRef.current;
    if (root === null) return null;
    return sendButtonRef.current ?? focusTargetAmong(root, recipientIds);
  };

  const { drag, onPointerDown } = useListDrag({ groups, sections, places });

  const sectionControls = (group: SectionGroup): SectionControls => {
    const index = sections.findIndex(
      (section) => section.id === group.section.id,
    );
    const insert =
      drag?.kind === 'section' && drag.gap !== null ? drag.gap : null;
    return {
      first: index === 0,
      last: index === sections.length - 1,
      onRename: (name) => places.renameSection(group.section.id, name),
      onMove: (move) =>
        places.moveSection(
          group.section,
          move === 'up' ? index - 1 : index + 1,
        ),
      onRequestDelete: () => requestSectionDelete(group),
      dragged: drag?.kind === 'section' && drag.sectionId === group.section.id,
      dropTarget:
        drag?.kind === 'thread' && drag.sectionId === group.section.id,
      insertLine:
        insert === index
          ? 'before'
          : insert === sections.length && index === sections.length - 1
            ? 'after'
            : null,
    };
  };

  const renderRow = (entry: ThreadListEntry, group: ThreadGroup): ReactNode =>
    renderItem(entry, {
      dragged: drag?.kind === 'thread' && drag.entryId === entry.id,
      selection: {
        selected: selection.ids.has(entry.id),
        onSelect: (mode) => select(entry.id, mode),
      },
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
      onPointerDown={onPointerDown}
    >
      {selectedEntries.length > 0 && (
        <SelectionBar
          entries={selectedEntries}
          actions={selectionActions}
          onSendMessage={openMessageDialog}
          sendButtonRef={sendButtonRef}
          onClear={() => setSelection(NO_SELECTION)}
          onRemoving={focusAfterRemoval}
          onRestored={(entry) => setRestoredEntry(entry.id)}
        />
      )}
      {state.kind === 'loading' && <ListSkeleton />}
      {state.kind === 'error' && (
        <div className="flex flex-col items-start gap-2 px-4 py-2 text-caption">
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
        <div className="px-4 py-2 text-caption">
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
          section={group.kind === 'section' ? sectionControls(group) : null}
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
      {sectionDeleteDialog}
      {messaging !== null && (
        <SendToSelectedDialog
          selected={messaging}
          onSent={() => setSelection(NO_SELECTION)}
          onClosed={() => setMessaging(null)}
          finalFocus={focusAfterMessaging}
        />
      )}
    </div>
  );
}

type SectionControls = Pick<
  SectionHeaderProps,
  'first' | 'last' | 'onRename' | 'onMove' | 'onRequestDelete'
> & {
  /** The section is being dragged: its header and rows fade to 50 % (history-group.md, «Тащат раздел»). */
  dragged: boolean;
  /** A conversation dragged over the section would go in it (history-group.md, «Приёмник»). */
  dropTarget: boolean;
  /** Where the 2 px line of a dragged section's new place stands. */
  insertLine: 'before' | 'after' | null;
};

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
  const dragProps =
    group.kind === 'section' && section !== null
      ? {
          [SECTION_GROUP_ATTRIBUTE]: group.section.id,
          [SECTION_DROP_TARGET_ATTRIBUTE]: section.dropTarget ? '' : undefined,
        }
      : {};
  return (
    <>
      {before}
      <SidebarGroup
        {...dragProps}
        className={cn(
          'group/section gap-1 pt-3 pb-0 first:pt-2',
          section?.dragged === true && 'opacity-50',
          section?.dropTarget === true && 'bg-state-hover',
        )}
      >
        {section?.insertLine === 'before' && <InsertLine edge="top" />}
        {section?.insertLine === 'after' && <InsertLine edge="bottom" />}
        {group.kind === 'section' && section !== null ? (
          <SectionHeader
            section={group.section}
            headingId={headingId}
            first={section.first}
            last={section.last}
            onRename={section.onRename}
            onMove={section.onMove}
            onRequestDelete={section.onRequestDelete}
          />
        ) : (
          <SidebarGroupLabel id={headingId} render={<h2 />}>
            {group.kind === 'date'
              ? t(`dateGroup.${group.key}`)
              : t('list.pinned')}
          </SidebarGroupLabel>
        )}
        {group.entries.length === 0 ? (
          <p className="flex h-(--sidebar-row) items-center px-2 text-caption text-subtle-foreground">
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

/**
 * history-group.md, «Тащат раздел»: the 2 px `--ring` line in the 12 px gap between two groups — above the group, or
 * below the last section.
 */
function InsertLine({ edge }: { edge: 'top' | 'bottom' }) {
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-2 h-0.5 bg-ring',
        edge === 'top' ? 'top-[5px]' : '-bottom-[7px]',
      )}
    />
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
  const defaultLevel = useStore(
    services.currentUser,
    (s) => s.user?.notificationLevel ?? null,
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
        createdCustom: services.listAdapter.createdCustom,
        now,
      }),
    [threadItems, activityAt, now, services, savedLevels],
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
    focusAfterNewChat();
  }, [pathname]);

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
  const eachOf = async (
    entries: readonly ThreadListEntry[],
    act: (entry: ThreadListEntry) => Promise<boolean>,
  ): Promise<ThreadListEntry[]> => {
    const done = await Promise.all(entries.map(act));
    return entries.filter((_, index) => done[index]);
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
