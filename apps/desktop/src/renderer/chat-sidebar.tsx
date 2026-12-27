import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  groupThreads,
  historyGroupKey,
  listPlaces,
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
  ArchiveThreadItem,
  ChatHistoryActions,
  ConversationSearch,
  DropdownMenu,
  DropdownMenuContent,
  useNow,
  ChatHistoryButton,
  ChatHistoryEmpty,
  ChatHistoryError,
  ChatHistoryGroup,
  SidebarMenuItem,
} from '@overture-os/ui';

export function useThreadTitle() {
  const t = useTranslations('shell.thread');
  return (thread: ThreadSummary | null) => thread?.title ?? t('untitled');
}

export type ChatHistory = Pick<
  ThreadListResponse,
  'threads' | 'pinned' | 'sections'
>;

type Props = {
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
      aria-label={common('chatHistory')}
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
              <SidebarMenuItem key={thread.id}>
                <ChatHistoryButton
                  isActive={selectedId === thread.id}
                  title={thread.title ?? undefined}
                  onClick={() => open(thread)}
                >
                  {threadTitle(thread)}
                </ChatHistoryButton>
                <DropdownMenu>
                  <ChatHistoryActions
                    title={threadTitle(thread)}
                    isActive={selectedId === thread.id}
                  />
                  <DropdownMenuContent align="end" className="w-auto min-w-45">
                    <ArchiveThreadItem
                      onClick={() => void moveToArchive(thread.id)}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            ))}
          </ChatHistoryGroup>
        ))}
      </ConversationSearch>
    </Sidebar>
  );
}
