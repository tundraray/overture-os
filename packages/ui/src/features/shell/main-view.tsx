'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect } from 'react';

import {
  isChatRoute,
  NEW_THREAD_TARGET,
  parseShellRoute,
} from '@overture-os/client';

import { useAppPath, useAppPlatform, useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { lazyScreen, PageLoadError, WidePageLoading } from '../../lazy-screen';
import {
  useChatPlace,
  useConversationFeed,
  useMainViewState,
} from '../../lib/shell/main-view-state';
import { useShellActions } from '../../lib/shell/shell-actions';
import { useShellServices } from '../../lib/shell/shell-services';
import { DeletedNotice, ThreadNotice } from '../../thread-notice';
import { ArchivedStrip } from '../archive/archived-strip';
import { FeedProvider } from '../chat/feed/feed-context';
import {
  EditableUserMessage,
  EditMessageButton,
  MessageEditProvider,
} from '../chat/thread/message-edit';
import { MessageLinkButton } from '../chat/thread/message-link-button';
import { MessageStar } from '../chat/thread/message-star';
import { ShellWelcome } from '../chat/thread/shell-welcome';
import type { ThreadComponents } from '../chat/thread/thread-context';
import { Thread } from '../chat/thread/thread.aui';
import {
  ProjectOverview,
  ProjectPageProvider,
  useProjectPage,
} from '../projects/project-page';

import { AskAsideButton, AskAsideSelectionAction } from './workspace/ask-aside';
import {
  BranchFromAnswerButton,
  BranchFromMessageButton,
} from './workspace/branch-from-here';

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
/** A project's page: a new chat under the project's lists. */
const PROJECT_COMPONENTS: ThreadComponents = {
  ...THREAD_COMPONENTS,
  EmptyPage: ProjectOverview,
};
/** E-8: the open thread was deleted elsewhere — the feed stays, the notice takes the composer's place. */
const DELETED_THREAD_COMPONENTS: ThreadComponents = {
  Welcome: ShellWelcome,
  DeletedNotice,
};

/**
 * The main area by route: a conversation — the feed (its skeleton with a send-blocked composer while the URL thread
 * resolves; E-8 notice once deleted), or TH-06 / TH-07; `/chat/archive` — the archive (history-organisation HO-07);
 * `/notifications` — the notification centre; a project's page — a new chat under the project's lists;
 * any other path — the app's screen of the section.
 */
export function MainView() {
  const path = useAppPath();
  const { SectionScreen } = useAppPlatform();
  const route = parseShellRoute(path);
  if (route.kind === 'archive') return <ArchiveScreen />;
  if (route.kind === 'notifications') return <NotificationCentreScreen />;
  if (!isChatRoute(route)) return <SectionScreen path={path} />;
  return (
    <ProjectPageProvider
      projectId={route.kind === 'project' ? route.projectId : undefined}
    >
      <ConversationView />
    </ProjectPageProvider>
  );
}

function ConversationView() {
  const logger = useLogger();
  const { view, routeThreadId, mainRemoteId } = useMainViewState();
  const { newChat, leaveTo, retrySwitch, retryHistory } = useShellActions();
  const { libraryIndex, composerSeed, feeds } = useShellServices();
  const project = useProjectPage();
  const place = useChatPlace();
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
  // The conversation a chip was put for is gone — the chip goes to a new one. A
  // conversation that was open here stays on its notice with what was typed in it.
  useEffect(() => {
    if (!notFound || routeThreadId === undefined) return;
    const chips = composerSeed.getState().chips.get(routeThreadId) ?? [];
    if (
      chips.every(composerSeed.isSavedChip) ||
      feeds.known(routeThreadId)?.getState().view != null
    )
      return;
    composerSeed.move(routeThreadId, NEW_THREAD_TARGET);
    leaveTo('/');
    focusShellTarget('composer', logger);
  }, [notFound, routeThreadId, composerSeed, feeds, leaveTo, logger]);

  if (project.missing)
    return <ThreadNotice variant="project-not-found" typedIn={place} />;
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
                  : project.projectId === undefined
                    ? THREAD_COMPONENTS
                    : PROJECT_COMPONENTS
              }
              historyPending={
                view.kind === 'switching' ||
                (routeThreadId !== undefined && bodyLoading)
              }
              sendBlocked={
                project.projectId !== undefined &&
                project.read.data === undefined
              }
              seedTarget={place}
            />
          </MessageEditProvider>
        </FeedProvider>
      );
    case 'not-found':
      return (
        <ThreadNotice variant="not-found" typedIn={place} onNewChat={newChat} />
      );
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
