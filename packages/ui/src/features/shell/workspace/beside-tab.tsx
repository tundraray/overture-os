'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  conversationName,
  isConversationShown,
  type FeedStore,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';

import { useAppPlatform, useLogger } from '../../../app-platform';
import { BesideHeading } from '../../../beside-chat';
import { leaveThenGo } from '../../../documents/leave-guard';
import { focusShellTarget } from '../../../focus';
import {
  BesideTabContext,
  useBesideOpener,
} from '../../../lib/shell/beside-tab';
import { ChatTasksContext } from '../../../lib/shell/chat-tasks';
import {
  useShellServices,
  useShellStatus,
} from '../../../lib/shell/shell-services';
import { useAssistant } from '../../../lib/shell/use-assistant';
import { TabError } from '../../../panel-read';
import { TabClosed, type GoneItem } from '../../../tab-state';
import { CopyTyped } from '../../../thread-notice';
import { isFinePointer } from '../../../use-media-query';
import {
  FeedProvider,
  FeedRuntimeProvider,
} from '../../chat/feed/feed-context';
import { sendFromSeat, useFeedRuntime } from '../../chat/feed/use-feed-runtime';
import { MessageEditProvider } from '../../chat/thread/message-edit';
import type { ThreadComponents } from '../../chat/thread/thread-context';
import { Thread } from '../../chat/thread/thread.aui';
import {
  ToMainChatButton,
  ToMainSelectionAction,
} from '../../chat/thread/to-main-chat';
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
 * the conversation list, without a name or closed a neutral one. Read where the shell's runtime is, outside the tab's own.
 */
function useBesideTitle(threadId: string): string {
  const t = useTranslations('shell.panel.beside');
  const assistant = useAssistant();
  const feed = useBesideFeed(threadId);
  const readTitle = useStore(feed, (state) =>
    state.view?.kind === 'thread' ? (state.view.thread.title ?? '') : null,
  );
  const listTitle = useAuiState(
    (s) =>
      s.threads.threadItems.find((item) => item.remoteId === threadId)?.title ??
      '',
  );
  const shown = useShellStatus((state) => isConversationShown(state, threadId));
  return shown
    ? conversationName(
        { id: threadId, title: readTitle ?? listTitle },
        assistant,
        t('untitled'),
      )
    : t('untitled');
}

/** The pill's name (FW-11, MC-13). */
export function BesideName({ threadId }: { threadId: string }) {
  return useBesideTitle(threadId);
}

/**
 * The tab's body (FW-11; C3 «открыть беседу рядом», «живой ответ»): the conversation row and the main area's `Thread`
 * over the beside conversation's store, in the tab's context. Mounted anew for each conversation (keyed by it), so a
 * new one gets its own runtime and field. While it is on screen the second stream watches the conversation,
 * and its `Thread` marks the conversation read as the main area does. A conversation that is
 * closed or deleted shows «no longer exists» without feed or field — a foreign one looks the same;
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
  const { besideLive, composerSeed, slots } = useShellServices();
  const { cliOnComputer } = useAppPlatform();
  const feed = useBesideFeed(threadId);
  const title = useBesideTitle(threadId);
  const loaded = useStore(feed, (state) => state.loaded);
  const loadError = useStore(feed, (state) => state.loadError);
  const shown = useShellStatus((state) => isConversationShown(state, threadId));
  // KD-2: the message goes with the field's chip, pills, tiles and plan mode of this conversation.
  // The beside conversation's plan cards read its own list (chat-elements KD-2).
  const chatTasks = useChatTasks(feed);
  const runtime = useFeedRuntime(feed, slots.feedWidgets.tools, (text) =>
    sendFromSeat(feed, text, {
      composerSeed,
      target: threadId,
      computer: cliOnComputer,
    }),
  );

  useEffect(() => {
    void besideLive.watch(`thread:${threadId}`);
    return () => besideLive.dispose();
  }, [besideLive, threadId]);

  const tab = useBesideOpener();

  if (!shown) {
    const gone: GoneItem = 'conversation';
    return (
      <TabClosed text={t('gone', { item: gone })} onClose={onClose}>
        <CopyTyped target={threadId} />
      </TabClosed>
    );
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
  const logger = useLogger();
  const { leaveGuard } = useShellServices();
  const { navigate } = useAppPlatform();
  // The tab closes only once the move is decided: "Stay" leaves it and the screen as they were.
  const open = (): void =>
    leaveThenGo(leaveGuard, () => {
      onClose();
      navigate(threadPath(threadId));
      focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger);
    });
  return <BesideHeading title={title} open={open} />;
}
