'use client';

import { useEffect, useMemo } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  FeedProvider,
  FeedRuntimeProvider,
} from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import {
  sendFromSeat,
  useFeedRuntime,
} from '@/features/chat/feed/use-feed-runtime';
import { MessageEditProvider } from '@/features/chat/thread/message-edit';
import { Thread } from '@/features/chat/thread/thread.aui';
import { type ThreadComponents } from '@/features/chat/thread/thread-context';
import {
  ToMainChatButton,
  ToMainSelectionAction,
} from '@/features/chat/thread/to-main-chat';
import { TabClosed, TabError, type GoneItem } from '@/components/tab-state';
import { Button } from '@/components/ui/button';
import { focusShellTarget, isFinePointer } from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import { BesideTabContext, type BesideTab } from '@/lib/shell/beside-tab';
import { ChatTasksContext } from '@/lib/shell/chat-tasks';
import { leaveThenGo } from '@/lib/shell/leave-guard';
import { useShellServices, useShellStatus } from '@/lib/shell/shell-services';
import { THREAD_COMPONENTS } from '../main-view';
import { BranchFromAnswerButton } from './branch-from-here';
import { useChatTasks } from './schema-panel';

/**
 * The beside conversation's tab (feed-widgets design-beside.md, KD-1 – KD-3, KD-5; UXRD FW-11): another conversation of
 * the user in the panel, with the same feed and field as in the main area.
 */

/** "To main chat" in place of "Ask aside", then "Branch from here", after "Copy" of an answer (FW-13). */
const BesideAssistantActions = () => (
  <>
    <ToMainChatButton />
    <BranchFromAnswerButton />
  </>
);

/** The main area's set with the tab's two differences (KD-2): the answer's action bar and the selection's variant. */
const BESIDE_COMPONENTS: ThreadComponents = {
  ...THREAD_COMPONENTS,
  AssistantActions: BesideAssistantActions,
  SelectionAction: ToMainSelectionAction,
};

/** The beside conversation's store, created and read on first use; the pill and the body share it. */
function useBesideFeed(threadId: string): FeedStore {
  const { feeds } = useShellServices();
  return useMemo(() => feeds.forThread(threadId), [feeds, threadId]);
}

/**
 * The conversation's title for the pill and the conversation row (KD-1): from its read, before that from its row in
 * the conversation list, without a name MC-13. Read where the shell's runtime is, outside the tab's own.
 */
function useBesideTitle(threadId: string): string {
  const t = useTranslations('shell.panel.beside');
  const feed = useBesideFeed(threadId);
  const readTitle = useStore(feed, (state) =>
    state.view?.kind === 'thread' ? (state.view.thread.title ?? '') : null,
  );
  const listTitle = useAuiState(
    (s) =>
      s.threads.threadItems.find((item) => item.remoteId === threadId)?.title ??
      '',
  );
  const title = (readTitle ?? listTitle).trim();
  return title === '' ? t('untitled') : title;
}

/** The pill's name (FW-11, MC-13). */
export function BesideName({ threadId }: { threadId: string }) {
  return useBesideTitle(threadId);
}

/**
 * The tab's body (FW-11; C3 «открыть беседу рядом», «живой ответ»): the conversation row and the main area's `Thread`
 * over the beside conversation's store, in the tab's context. Mounted anew for each conversation (keyed by it), so a
 * new one gets its own runtime and field. While it is on screen the second stream watches the conversation (KD-3,
 * Invariant 5), and its `Thread` marks the conversation read as the main area does. A conversation the store read as
 * 404, or one deleted meanwhile, shows «no longer exists» without feed or field — a foreign one looks the same (KD-6);
 * another failed first read shows the error with "Try again".
 */
export function BesideTabBody({
  threadId,
  onClose,
}: {
  threadId: string;
  onClose: () => void;
}) {
  const t = useTranslations('shell.panel');
  const { besideLive, panel, composerSeed, slots } = useShellServices();
  const feed = useBesideFeed(threadId);
  const title = useBesideTitle(threadId);
  const loaded = useStore(feed, (state) => state.loaded);
  const loadError = useStore(feed, (state) => state.loadError);
  const deleted = useShellStatus(
    (state) => state.history[threadId] === 'deleted',
  );
  // KD-2: the message goes with the field's chip, pills, tiles and plan mode of this conversation.
  // The beside conversation's plan cards read its own list (chat-elements KD-2).
  const chatTasks = useChatTasks(feed);
  const runtime = useFeedRuntime(feed, slots.feedWidgets.tools, (text) =>
    sendFromSeat(feed, text, { composerSeed, target: threadId }),
  );

  useEffect(() => {
    void besideLive.watch(`thread:${threadId}`);
    return () => besideLive.dispose();
  }, [besideLive, threadId]);

  const tab = useMemo(
    (): BesideTab => ({
      open: (other) => {
        const { threadId: onScreen } = panel.getState();
        // The conversation on screen is already there (Invariant 2).
        if (other === onScreen) return;
        // As a move to another conversation in the main area, focus goes to its field.
        panel.open(
          onScreen,
          { kind: 'beside', threadId: other },
          null,
          'beside-composer',
        );
      },
    }),
    [panel],
  );

  if (loadError === 'not_found' || deleted) {
    const gone: GoneItem = 'conversation';
    return <TabClosed text={t('gone', { item: gone })} onClose={onClose} />;
  }
  if (!loaded && loadError === 'failed')
    return <TabError text={t('loadError')} onRetry={() => void feed.load()} />;

  return (
    <BesideTabContext value={tab}>
      <ChatTasksContext value={chatTasks}>
        <FeedProvider feed={feed}>
          <div
            data-slot="beside-tab"
            className="flex h-full min-h-0 flex-col gap-2"
          >
            <BesideRow threadId={threadId} title={title} onClose={onClose} />
            <div className="min-h-0 flex-1">
              <MessageEditProvider>
                <FeedRuntimeProvider runtime={runtime}>
                  <Thread
                    components={BESIDE_COMPONENTS}
                    // Until the store has read the conversation: the feed's skeleton, sending blocked (FW-11, Loading).
                    historyPending={!loaded}
                    seedTarget={threadId}
                  />
                </FeedRuntimeProvider>
              </MessageEditProvider>
            </div>
          </div>
        </FeedProvider>
      </ChatTasksContext>
    </BesideTabContext>
  );
}

/**
 * The conversation row (FW-11): its title, and "Open" (MC-13), the beside conversation's only way into the main area
 * (KD-5, AC-11.4): the tab closes and the shell leaves for the conversation's address, asking about unsaved changes as
 * any move does; focus goes as from the conversation list.
 */
function BesideRow({
  threadId,
  title,
  onClose,
}: {
  threadId: string;
  title: string;
  onClose: () => void;
}) {
  const t = useTranslations('shell.panel.beside');
  const { leaveGuard } = useShellServices();
  const router = useRouter();
  // The tab closes only once the move is decided: "Stay" leaves it and the screen as they were.
  const open = (): void =>
    leaveThenGo(leaveGuard, () => {
      onClose();
      router.push(threadPath(threadId));
      focusShellTarget(isFinePointer() ? 'composer' : 'page-title');
    });
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b">
      <p className="text-foreground min-w-0 flex-1 truncate text-ui font-medium">
        {title}
      </p>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('openName', { name: title })}
        onClick={open}
      >
        {t('open')}
      </Button>
    </div>
  );
}
