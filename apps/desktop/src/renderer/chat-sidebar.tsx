import { useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'use-intl';
import {
  groupThreads,
  type HistoryPlacesStore,
  markItemsOf,
  shownState,
  type ThreadListEntry,
  threadOrigin,
  type ChatApi,
  type SearchStore,
} from '@overture-os/client';
import type {
  ConversationMatch,
  NotificationLevel,
  ThreadListItem,
  ThreadSummary,
} from '@overture-os/contracts';
import {
  ChatSidebar as Sidebar,
  ArchiveNavigation,
  actionsButtonOf,
  ConversationSearch,
  focusTargetAfterRemoval,
  ImportThreadAction,
  HistoryGroups,
  HistorySelection,
  ThreadHistoryItem,
  useNow,
  ChatHistoryEmpty,
  ChatHistoryError,
} from '@overture-os/ui';
import { useDeleteThreadDialog, type HistoryActions } from './history-actions';

export function useThreadTitle() {
  const t = useTranslations('shell.thread');
  return (thread: ThreadSummary | null) => thread?.title ?? t('untitled');
}

type Props = {
  actions: HistoryActions;
  search: SearchStore;
  openMatch: (match: ConversationMatch) => void;
  archive: boolean;
  setArchived: ChatApi['setThreadArchived'];
  openArchive: () => void;
  history: readonly ThreadListItem[] | null;
  places: HistoryPlacesStore;
  defaultLevel: NotificationLevel;
  toasterId: string;
  focusConversation: () => void;
  openBeside?: (id: string, opener: HTMLElement | null) => void;
  selectedId: string | undefined;
  failed: boolean;
  reload: () => Promise<void>;
  open: (thread: ThreadSummary | null) => void;
};

export function ChatSidebar({
  actions,
  setArchived,
  search,
  openMatch,
  archive,
  openArchive,
  history,
  places,
  defaultLevel,
  toasterId,
  focusConversation,
  selectedId,
  openBeside,
  failed,
  reload,
  open,
}: Props) {
  const t = useTranslations('shell');
  const common = useTranslations('common');
  const [archiveFailed, setArchiveFailed] = useState(false);
  const [movedSection, setMovedSection] = useState<{ name: string }>();
  const announce = useTranslations('announce');
  const locations = useSyncExternalStore(places.subscribe, places.getState);
  const now = useNow();
  const root = useRef<HTMLElement>(null);
  const { dialog, requestDelete } = useDeleteThreadDialog(async (id) => {
    const next = root.current && focusTargetAfterRemoval(root.current, [id]);
    if (await actions.remove(id)) next?.focus();
  });

  async function moveToArchive(id: string) {
    setArchiveFailed(false);
    try {
      await setArchived(id, true);
    } catch {
      setArchiveFailed(true);
    }
  }

  const marksOf = (entry: ThreadListEntry) =>
    markItemsOf({
      state: entry.state,
      answered: entry.answered,
      onScreen: entry.id === selectedId,
    });

  const groups = history
    ? groupThreads(
        history.map((thread): ThreadListEntry & { thread: ThreadListItem } => ({
          ...thread,
          thread,
          title: thread.title ?? undefined,
          origin: threadOrigin(thread.forkedFrom),
          remoteId: thread.id,
          activityAt: Date.parse(thread.updatedAt),
        })),
        locations,
        now,
      )
    : [];
  return (
    <Sidebar
      ref={root}
      aria-label={common('chatHistory')}
      action={<ImportThreadAction onClick={() => void actions.importFile()} />}
      navigation={
        <ArchiveNavigation isActive={archive} onClick={openArchive} />
      }
      newChat={{ children: t('sidebar.newChat'), onClick: () => open(null) }}
    >
      <ConversationSearch
        store={search}
        link={(match, mark) => (
          <button
            type="button"
            onClick={() => {
              mark();
              openMatch(match);
            }}
          />
        )}
      >
        {archiveFailed && (
          <p role="alert" className="px-4 py-2 text-caption text-destructive">
            {t('thread.archiveFailed')}
          </p>
        )}
        {failed && (
          <ChatHistoryError
            message={t('list.loadFailed')}
            retry={t('list.retry')}
            onRetry={() => void reload()}
          />
        )}
        {!failed && !history && (
          <p
            role="status"
            className="px-4 py-2 text-caption text-muted-foreground"
          >
            {t('list.loading')}
          </p>
        )}
        {!failed && history && !groups.length && (
          <ChatHistoryEmpty
            title={t('list.empty')}
            hint={t('list.emptyHint')}
          />
        )}
        <HistorySelection
          groups={history ? groups : undefined}
          actions={{ ...actions.selection, marksOf }}
          openThreadId={selectedId}
          focusComposer={focusConversation}
          toasterId={toasterId}
        >
          {(selectionFor) => (
            <HistoryGroups
              groups={groups}
              places={{
                place: places.place,
                createSectionWith: places.createSectionWith,
                renameSection: places.renameSection,
                deleteSection: places.deleteSection,
                moveSection: async (section, to) => {
                  const moved = await places.moveSection(section.id, to);
                  if (moved) setMovedSection({ name: section.name });
                  return moved;
                },
              }}
              renderItem={(entry, placement) => (
                <ThreadHistoryItem
                  {...placement}
                  key={entry.id}
                  entry={entry}
                  onOpenBeside={
                    openBeside && ((opener) => openBeside(entry.id, opener))
                  }
                  selection={selectionFor(entry)}
                  state={shownState(entry.state, {
                    onScreen: selectedId === entry.id,
                  })}
                  isActive={selectedId === entry.id}
                  marks={marksOf(entry)}
                  onMark={(value) => void actions.mark(entry.id, value)}
                  notifications={{
                    defaultLevel,
                    onChoose: (level) =>
                      void actions.notifyLevel(entry.id, level),
                  }}
                  onOpen={() => open(entry.thread)}
                  onRename={(title) => void actions.rename(entry.id, title)}
                  onUpdateTitle={() => void actions.regenerate(entry.id)}
                  onCopyLink={() => void actions.copyLink(entry.id)}
                  onExport={() =>
                    void actions.exportFile(entry.id, entry.thread.title)
                  }
                  onFork={() => void actions.fork(entry.id)}
                  onArchive={() => void moveToArchive(entry.id)}
                  onRequestDelete={() =>
                    requestDelete(
                      entry.id,
                      entry.thread.title,
                      root.current && actionsButtonOf(root.current, entry.id),
                    )
                  }
                />
              )}
            />
          )}
        </HistorySelection>
        <div role="status" className="sr-only">
          {movedSection && announce('sectionMoved', movedSection)}
        </div>
      </ConversationSearch>
      {dialog}
    </Sidebar>
  );
}
