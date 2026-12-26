'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useAuiState } from '@assistant-ui/react';
import { ArchivedStrip } from '@/features/archive/archived-strip';
import { Thread } from '@/features/chat/thread/thread.aui';
import { type ThreadComponents } from '@/features/chat/thread/thread-context';
import {
  EditableUserMessage,
  EditMessageButton,
  MessageEditProvider,
} from '@/features/chat/thread/message-edit';
import { MessageLinkButton } from '@/features/chat/thread/message-link-button';
import { MessageStar } from '@/features/chat/thread/message-star';
import { FeedProvider } from '@/features/chat/feed/feed-context';
import { focusShellTarget } from '@/lib/focus';
import { NEW_THREAD_TARGET } from '@/lib/shell/composer-seed';
import { parseShellRoute } from '@/lib/shell-route';
import {
  useConversationFeed,
  useMainViewState,
} from '@/lib/shell/main-view-state';
import { AskAsideButton, AskAsideSelectionAction } from './workspace/ask-aside';
import {
  BranchFromAnswerButton,
  BranchFromMessageButton,
} from './workspace/branch-from-here';
import { useShellActions } from '@/lib/shell/shell-actions';
import { useShellServices } from '@/lib/shell/shell-services';
import { ShellWelcome } from '@/features/chat/thread/shell-welcome';
import { DeletedNotice, ThreadNotice } from '@/components/thread-notice';
import { orOnFailure, ScreenLoadError } from '@/components/lazy-screen';
import { PageContainer } from '@/components/page-container';
import { TabLoading } from '@/components/tab-state';

const WidePageLoading = () => (
  <PageContainer variant="wide">
    <TabLoading />
  </PageContainer>
);
const NarrowPageLoading = () => (
  <PageContainer variant="narrow">
    <TabLoading />
  </PageContainer>
);

const PageLoadError = () => (
  <PageContainer variant="wide">
    <ScreenLoadError />
  </PageContainer>
);

/*
 * Every section screen is its own chunk, loaded on the first visit, so a conversation opens without their code. The
 * loading state stands in the column of the screen it waits for; a failed load shows its error there too.
 */
const AccountScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/account/account-screen').then((m) => m.AccountScreen),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const AdminGate = dynamic(
  () =>
    orOnFailure(
      import('@/features/admin/admin-gate').then((m) => m.AdminGate),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const NotificationCentreScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/notification-centre/notification-centre-screen').then(
        (m) => m.NotificationCentreScreen,
      ),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const AppPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/apps/app-page').then((m) => m.AppPage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const SpaceScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/space-screen').then((m) => m.SpaceScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const DocumentPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/document-page').then((m) => m.DocumentPage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const FilePage = dynamic(
  () =>
    orOnFailure(
      import('@/features/space/file-page').then((m) => m.FilePage),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const ArchiveScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/archive/archive-screen').then((m) => m.ArchiveScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const MemoryPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/memory/memory-page').then((m) => m.MemoryPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const LibraryScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/library-screen').then((m) => m.LibraryScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const ScheduleScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/schedules/schedule-screen').then(
        (m) => m.ScheduleScreen,
      ),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const SchedulesScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/schedules/schedules-screen').then(
        (m) => m.SchedulesScreen,
      ),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const TaskScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/tracker/task-screen').then((m) => m.TaskScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const TasksScreen = dynamic(
  () =>
    orOnFailure(
      import('@/features/tracker/tasks-screen').then((m) => m.TasksScreen),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);
const RecordPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/record-page').then((m) => m.RecordPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
);
const NewRecordPage = dynamic(
  () =>
    orOnFailure(
      import('@/features/library/record-page').then((m) => m.NewRecordPage),
      PageLoadError,
    ),
  { loading: NarrowPageLoading },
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
 * The main area by route: `/account` — "My access"; a conversation — the feed (its skeleton
 * with a send-blocked composer while the URL thread resolves; E-8 notice once deleted), or TH-06 / TH-07;
 * `/admin/…` — the panel behind `AdminGate`; `/chat/archive` — the archive (history-organisation HO-07); `/notifications` — the notification centre (attention-push AP-09); `/library` — the library list; `/library/<id>` — the record page;
 * `/schedules` — the schedules list; `/schedules/<id>` — a schedule's page; `/tasks` — the tracker's list; `/tasks/<id>` — a task's screen; `/space` — "Space"; `/space/documents/<id>` and `/space/files/<id>` — a document's and a file's page; `/apps/<id>` — an app's page.
 */
export function MainView() {
  const route = parseShellRoute(usePathname());
  const services = useShellServices();

  if (route.kind === 'account')
    return <AccountScreen currentUser={services.currentUser} />;
  if (route.kind === 'admin') return <AdminGate route={route} />;
  if (route.kind === 'archive') return <ArchiveScreen />;
  if (route.kind === 'notifications') return <NotificationCentreScreen />;
  if (route.kind === 'library' && route.page.kind === 'list')
    return <LibraryScreen />;
  // Self-learning ME-01: a deep agent's memory; a new key per deep agent, so nothing of one carries over to the next.
  if (route.kind === 'library' && route.page.kind === 'memory') {
    return (
      <MemoryPage key={route.page.id} id={route.page.id} variant="library" />
    );
  }
  // A new key per record: the copy dialog and focus of one record never carry over to the next.
  if (route.kind === 'library' && route.page.kind === 'record')
    return <RecordPage key={route.page.id} id={route.page.id} />;
  if (route.kind === 'library' && route.page.kind === 'new')
    return (
      <NewRecordPage key={route.page.recordKind} kind={route.page.recordKind} />
    );
  if (route.kind === 'tracker') return <TasksScreen />;
  // A new key per task: the dialogs, the comment draft and the switch of one never carry over to the next.
  if (route.kind === 'trackerTask')
    return <TaskScreen key={route.taskId} id={route.taskId} />;
  if (route.kind === 'space') return <SpaceScreen />;
  // A new key per item: the views, the dialogs and the drafts of one never carry over to the next.
  if (route.kind === 'document')
    return (
      <DocumentPage key={route.documentId} documentId={route.documentId} />
    );
  if (route.kind === 'file')
    return <FilePage key={route.fileId} fileId={route.fileId} />;
  // A new key per app: the dialogs and the screen of one never carry over to the next.
  if (route.kind === 'app')
    return <AppPage key={route.appId} id={route.appId} />;
  if (route.kind === 'schedules') return <SchedulesScreen />;
  // A new key per schedule: the dialogs and the history of one never carry over to the next.
  if (route.kind === 'schedule')
    return <ScheduleScreen key={route.scheduleId} id={route.scheduleId} />;
  return <ConversationView />;
}

function ConversationView() {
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
    focusShellTarget('composer');
  }, [notFound, routeThreadId, composerSeed, leaveTo]);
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
