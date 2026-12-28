import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  groupThreads,
  historyGroupKey,
  listPlaces,
  threadOrigin,
  type ChatApi,
  type SearchStore,
} from '@overture-os/client';
import type {
  ConversationMatch,
  ThreadListResponse,
  ThreadSummary,
} from '@overture-os/contracts';
import {
  ChatSidebar as Sidebar,
  ArchiveNavigation,
  actionsButtonOf,
  ConversationSearch,
  focusTargetAfterRemoval,
  ImportThreadAction,
  linkOfRow,
  ThreadHistoryRow,
  useNow,
  ChatHistoryButton,
  ChatHistoryEmpty,
  ChatHistoryError,
  ChatHistoryGroup,
} from '@overture-os/ui';
import { useDeleteThreadDialog, type HistoryActions } from './history-actions';

export function useThreadTitle() {
  const t = useTranslations('shell.thread');
  return (thread: ThreadSummary | null) => thread?.title ?? t('untitled');
}

export type ChatHistory = Pick<
  ThreadListResponse,
  'threads' | 'pinned' | 'sections'
>;

type Props = {
  actions: HistoryActions;
  search: SearchStore;
  openMatch: (match: ConversationMatch) => void;
  archive: boolean;
  setArchived: ChatApi['setThreadArchived'];
  openArchive: () => void;
  history: ChatHistory | null;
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
  selectedId,
  failed,
  reload,
  open,
}: Props) {
  const t = useTranslations('shell');
  const common = useTranslations('common');
  const threadTitle = useThreadTitle();
  const [archiveFailed, setArchiveFailed] = useState(false);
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

  const groups = history
    ? groupThreads(
        history.threads.map((thread) => ({
          thread,
          remoteId: thread.id,
          activityAt: Date.parse(thread.updatedAt),
        })),
        listPlaces(history.pinned ?? [], history.sections ?? []),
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
        {groups.map((group) => (
          <ChatHistoryGroup
            key={historyGroupKey(group)}
            heading={
              group.kind === 'section'
                ? group.section.name
                : group.kind === 'pinned'
                  ? t('list.pinned')
                  : t(`dateGroup.${group.key}`)
            }
            emptyLabel={t('section.empty')}
          >
            {group.entries.map(({ thread }) => (
              <ThreadHistoryRow
                key={thread.id}
                threadId={thread.id}
                title={threadTitle(thread)}
                isActive={selectedId === thread.id}
                pinned={thread.pinned}
                onRename={(title) => void actions.rename(thread.id, title)}
                onUpdateTitle={
                  thread.titleSetByHand
                    ? undefined
                    : () => void actions.regenerate(thread.id)
                }
                onTogglePin={async (request) => {
                  if (await actions.place(thread.id, request)) {
                    requestAnimationFrame(
                      () =>
                        root.current &&
                        linkOfRow(root.current, thread.id)?.focus(),
                    );
                  }
                }}
                onCopyLink={() => void actions.copyLink(thread.id)}
                onExport={() =>
                  void actions.exportFile(thread.id, thread.title)
                }
                onFork={
                  thread.forkable
                    ? () => void actions.fork(thread.id)
                    : undefined
                }
                onArchive={() => void moveToArchive(thread.id)}
                onRequestDelete={() =>
                  requestDelete(
                    thread.id,
                    thread.title,
                    root.current && actionsButtonOf(root.current, thread.id),
                  )
                }
              >
                <ChatHistoryButton
                  origin={threadOrigin(thread.forkedFrom)}
                  isActive={selectedId === thread.id}
                  title={thread.title ?? undefined}
                  onClick={() => open(thread)}
                >
                  {threadTitle(thread)}
                </ChatHistoryButton>
              </ThreadHistoryRow>
            ))}
          </ChatHistoryGroup>
        ))}
      </ConversationSearch>
      {dialog}
    </Sidebar>
  );
}
