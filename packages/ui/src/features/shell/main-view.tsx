'use client';

import { useEffect, useState } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { parseShellRoute, NEW_THREAD_TARGET } from '@overture-os/client';
import { useAppPath, useAppPlatform, useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { lazyScreen, PageLoadError, WidePageLoading } from '../../lazy-screen';
import { FeedProvider } from '../chat/feed/feed-context';
import { useShellActions } from '../../lib/shell/shell-actions';
import { useShellServices } from '../../lib/shell/shell-services';
import { Thread } from '../chat/thread/thread.aui';
import type { ThreadComponents } from '../chat/thread/thread-context';
import {
  EditableUserMessage,
  EditMessageButton,
  MessageEditProvider,
} from '../chat/thread/message-edit';
import { MessageLinkButton } from '../chat/thread/message-link-button';
import { MessageStar } from '../chat/thread/message-star';
import {
  useConversationFeed,
  useMainViewState,
} from '../../lib/shell/main-view-state';
import { ShellWelcome } from '../chat/thread/shell-welcome';
import { ArchivedStrip } from '../archive/archived-strip';
import { AskAsideButton, AskAsideSelectionAction } from './workspace/ask-aside';
import {
  BranchFromAnswerButton,
  BranchFromMessageButton,
} from './workspace/branch-from-here';
import { DeletedNotice, ThreadNotice } from '../../thread-notice';

const ArchiveScreen = lazyScreen(
  () => import('../archive/archive-screen').then((m) => m.ArchiveScreen),
  { Loading: WidePageLoading, Fallback: PageLoadError },
);
const NotificationCentreScreen = lazyScreen(
  () =>
    import('../notification-centre/notification-centre-screen').then(
      (m) => m.NotificationCentreScreen,
    ),
  { Loading: WidePageLoading, Fallback: PageLoadError },
);

/** The star (composer-context PH-02) and "Branch from here" after "Copy" of the user's own message. */
const UserTrailingActions = () => (
  <>
    <MessageStar />
    <BranchFromMessageButton />
  </>
);

/** "Ask aside" and "Branch from here" after "Copy" of an answer without tool calls. */
const AssistantActions = () => (
  <>
    <AskAsideButton />
    <BranchFromAnswerButton />
  </>
);

/**
 * improvements IM-13, IM-05: a conversation's own messages get "Edit", the star and "Branch from here", its answers
 * "Ask aside" and "Branch from here"; a sub-agent's chat none. The beside conversation's tab starts from the same set
 * (feed-widgets design-beside.md, KD-2).
 */
export const THREAD_COMPONENTS: ThreadComponents = {
  Welcome: ShellWelcome,
  UserActions: EditMessageButton,
  MessageLink: MessageLinkButton,
  ArchivedNotice: ArchivedStrip,
  UserTrailingActions,
  AssistantActions,
  UserMessageBody: EditableUserMessage,
  SelectionAction: AskAsideSelectionAction,
};
/** E-8: the open thread was deleted elsewhere — the feed stays, the notice takes the composer's place. */
const DELETED_THREAD_COMPONENTS: ThreadComponents = {
  Welcome: ShellWelcome,
  DeletedNotice,
};

/**
 * The main area by route: a conversation — the feed (its skeleton with a send-blocked composer while the URL thread
 * resolves; E-8 notice once deleted), or TH-06 / TH-07; `/chat/archive` — the archive (history-organisation HO-07);
 * `/notifications` — the notification centre (attention-push AP-09); any other path — the app's screen of the section.
 */
export function MainView() {
  const path = useAppPath();
  const { SectionScreen } = useAppPlatform();
  const { kind } = parseShellRoute(path);
  if (kind === 'archive') return <ArchiveScreen />;
  if (kind === 'notifications') return <NotificationCentreScreen />;
  if (kind !== 'chat') return <SectionScreen path={path} />;
  return <ConversationView />;
}

function ConversationView() {
  const logger = useLogger();
  const { view, routeThreadId, mainRemoteId } = useMainViewState();
  const { newChat, leaveTo, retrySwitch, retryHistory } = useShellActions();
  const { libraryIndex, composerSeed } = useShellServices();
  const feed = useConversationFeed();
  // The run labels and the cards read the library list on entering each conversation (KD-2).
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex, routeThreadId]);
  // Until the runtime has put the first read into the thread, a URL thread keeps the skeleton
  // (no welcome flash while the list is still loading).
  const bodyLoading = useAuiState(
    (s) => s.thread.isLoading && s.thread.messages.length === 0,
  );
  const notFound = view.kind === 'not-found';
  // custom-agents Flow 3: the conversation a chip was put for is gone — the chip goes to a new one (CH-01).
  useEffect(() => {
    if (
      !notFound ||
      routeThreadId === undefined ||
      !composerSeed.getState().chips.has(routeThreadId)
    )
      return;
    composerSeed.move(routeThreadId, NEW_THREAD_TARGET);
    leaveTo('/');
    focusShellTarget('composer', logger);
  }, [notFound, routeThreadId, composerSeed, leaveTo, logger]);
  // The conversation the runtime held while the address last named one. The address may have named another: one that
  // was not found or has not loaded yet.
  const [leftThreadId, setLeftThreadId] = useState(mainRemoteId);
  if (routeThreadId !== undefined && mainRemoteId !== leftThreadId)
    setLeftThreadId(mainRemoteId);
  // The composer's seed target: the conversation, or the new one on `/` until its first message creates it. After
  // «New chat» the runtime holds the conversation just left for a moment: the target is already the new one.
  const createdThreadId =
    mainRemoteId === leftThreadId ? undefined : mainRemoteId;
  const seedTarget = routeThreadId ?? createdThreadId ?? NEW_THREAD_TARGET;

  switch (view.kind) {
    // One element for both kinds: the composer is not remounted when the history arrives.
    case 'thread':
    case 'switching':
      return (
        <FeedProvider feed={feed}>
          <MessageEditProvider>
            <Thread
              components={
                view.kind === 'thread' && view.deleted
                  ? DELETED_THREAD_COMPONENTS
                  : THREAD_COMPONENTS
              }
              historyPending={
                view.kind === 'switching' ||
                (routeThreadId !== undefined && bodyLoading)
              }
              seedTarget={seedTarget}
            />
          </MessageEditProvider>
        </FeedProvider>
      );
    case 'not-found':
      return <ThreadNotice variant="not-found" onNewChat={newChat} />;
    case 'load-error': {
      const onRetry = () => {
        if (view.retry === 'switch' && routeThreadId !== undefined)
          retrySwitch(routeThreadId);
        if (view.retry === 'history' && mainRemoteId !== undefined)
          retryHistory(mainRemoteId);
      };
      return (
        <ThreadNotice
          variant="load-error"
          onRetry={onRetry}
          onNewChat={newChat}
        />
      );
    }
  }
}
