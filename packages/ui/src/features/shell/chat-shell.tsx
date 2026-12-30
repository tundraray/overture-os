'use client';

import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useAui } from '@assistant-ui/react';
import { CloudOff } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import {
  setAdminRequiredHandler,
  setUnauthorizedHandler,
  type LiveStore,
  isChatRoute,
  isPageRoute,
  MESSAGE_PARAM,
  messageSeqOf,
  parseShellRoute,
  projectIdOfTarget,
  besideTabOf,
  createCoalescedRunner,
  watchNotFound,
  type ShellStatusState,
  type FeedStore,
} from '@overture-os/client';
import { WorkspaceLayout } from '../../workspace-panel';
import { ConversationFind } from '../../conversation-find';
import { useAttentionNotifications } from '../../use-attention-notifications';
import { useAppPath, useAppPlatform, useLogger } from '../../app-platform';
import { focusShellTarget, type FocusTarget } from '../../focus';
import { Announcer } from '../../announcer';
import { FeedProvider, useFeedSelector } from '../chat/feed/feed-context';
import { ChatTasksContext, type ChatTasks } from '../../lib/shell/chat-tasks';
import {
  useShellServices,
  useShellStatus,
  type ShellServices,
} from '../../lib/shell/shell-services';
import { ProjectSidebarWatch } from '../projects/project-sidebar';
import { useThreadDocuments } from '../chat/cards/notepad-document';
import {
  useChatPlace,
  useConversationFeed,
  useMainViewState,
  usePlaceView,
} from '../../lib/shell/main-view-state';
import { useGlobalShortcuts } from './use-global-shortcuts';
import { PanelLinkTarget } from './panel-link-target';
import { AppSidebar } from './app-sidebar';
import { CancelledEdits } from './cancelled-edits';
import { ChatHeader } from './chat-header';
import { ChatRuntimeProvider } from './chat-runtime-provider';
import { DocumentTitle } from './document-title';
import { LeaveGuardDialog } from './leave-guard-dialog';
import { MainView } from './main-view';
import { useConversationProject } from '../projects/use-conversation-project';
import { usePluginActions } from '../../lib/shell/use-plugin-actions';
import { PanelTabs } from './workspace/panel-tabs';
import { CommandPalette } from './palette/command-palette';
import { ShortcutsDialog } from './palette/shortcut-keys';
import { Tour } from './tour';
import { selectFocus, selectRun, useChatTasks } from './workspace/schema-panel';
import { TimeZoneSync } from './time-zone-sync';
import { useOpenPath } from './notifications/use-open-path';
import { AttentionIcon } from './attention-icon';
import { NotificationCentreWatch } from './notification-bell';
import { PageHeaderSlotProvider } from '../../page-header';
import { DocumentMarkupContext } from '../../documents/document-platform';
import { DOCUMENT_MARKUP } from './shell-document';

type ChatShellProps = {
  services: ShellServices;
  /** What this app alone watches while the shell is on screen, inside the shell's providers. */
  appWatches?: ReactNode;
  /** The app's own row of open screens, in the header in place of the screen's title. */
  tabs?: ReactNode;
  children?: ReactNode;
};

/**
 * SH-01: on the full height of the dynamic viewport, from 768 px the frame SH-02 — the rail, the sidebar card and the
 * content card with the header in the chrome row above it; below 768 px the main area over the shelf. It stands
 * inside the app's `AppPlatformContext` and `SidebarProvider`.
 */
export function ChatShell({
  services,
  appWatches,
  tabs,
  children,
}: ChatShellProps) {
  return (
    <ChatRuntimeProvider services={services}>
      <DocumentMarkupContext value={DOCUMENT_MARKUP}>
        <SessionWatch />
        <AdminRightWatch />
        <NotFoundWatch />
        <ProjectSidebarWatch />
        <ShellTimeZoneSync />
        <ShellAnnouncer />
        <GlobalShortcuts />
        <MessageLinkTarget />
        {/* Its own boundary: in Web the query is read only on the client. */}
        <Suspense fallback={null}>
          <PanelLinkTarget />
        </Suspense>
        <LeaveGuardDialog />
        <CancelledEdits />
        <AttentionNotifications />
        {appWatches}
        <AttentionIcon />
        <NotificationCentreWatch />
        <SkipLink />
        <AppSidebar />
        <PageHeaderSlotProvider>
          <ShellMain tabs={tabs}>{children}</ShellMain>
        </PageHeaderSlotProvider>
      </DocumentMarkupContext>
    </ChatRuntimeProvider>
  );
}

/**
 * The main area: the chat panel and the panel of tabs (WS-01…WS-03, feed-widgets FW-01) — beside the feed while
 * open from 1024 px, the right shelf below it. Only the user's actions open the panel (feed-widgets Invariant 1);
 * off a conversation's route it is not shown, and its state in the conversation does not change. The open panel's width narrows the sidebar first (D-18); where even a 240 px
 * sidebar leaves no room for the panel at its minimum, the sidebar folds for the time the panel stays open, without
 * touching the saved cookies (Invariant 1).
 */
function ShellMain({
  tabs,
  children,
}: Pick<ChatShellProps, 'tabs' | 'children'>) {
  const route = parseShellRoute(useAppPath());
  const placeView = usePlaceView();
  // Screens other than a chat and a closed conversation or project have no panel, and its button is hidden.
  const workspaceAllowed = isChatRoute(route) && placeView !== 'closed';
  const { conversationFind, feedTargets, live, panel, status } =
    useShellServices();
  const logger = useLogger();
  const feed = useConversationFeed();
  // Every conversation's plan cards read its list; the tab «Plan» is left out of a run's conversation (KD-6).
  const chatTasks = useChatTasks(workspaceAllowed ? feed : null);

  // The panel follows the conversation or the new chat on screen: its tabs come back.
  const { mainRemoteId } = useMainViewState();
  const place = useChatPlace();
  useEffect(() => {
    panel.show(place);
  }, [panel, place]);

  // From here on the conversation is told from its page by its own address.
  const openedThreadId = route.kind === 'chat' ? route.threadId : undefined;
  const justStarted = useShellStatus(
    (s) => openedThreadId !== undefined && openedThreadId in s.startedFrom,
  );
  useEffect(() => {
    if (justStarted && openedThreadId !== undefined)
      status.getState().setStartedFrom(openedThreadId, null);
  }, [justStarted, openedThreadId, status]);

  return (
    <WorkspaceLayout
      workspaceAllowed={workspaceAllowed}
      workspaceReady={placeView === 'shown'}
      panel={panel}
      renderPanel={(onHide) => (
        <PanelContent feed={feed} chatTasks={chatTasks} onHide={onHide} />
      )}
      after={
        <>
          <CommandPalette
            feed={feed}
            chatTasks={chatTasks}
            placeShown={placeView === 'shown'}
          />
          <ShortcutsDialog />
          <Tour />
          {children}
        </>
      }
    >
      {(workspaceOpen, toggleWorkspace) => (
        <>
          <DocumentTitle />
          <div className="relative flex min-h-0 flex-1 flex-col">
            <PageTop>
              <ChatHeader
                tabs={tabs}
                placeView={placeView}
                workspaceOpen={workspaceOpen}
                onToggleWorkspace={toggleWorkspace}
              />
              <ConnectionBar live={live} />
            </PageTop>
            <ConversationFind
              threadId={
                route.kind === 'chat' && placeView === 'shown'
                  ? (mainRemoteId ?? null)
                  : null
              }
              store={conversationFind}
              onClose={() => feedTargets.open(null)}
              focusFallback={() => focusShellTarget('composer', logger)}
            />
            <div className="min-h-0 flex-1">
              {/* The main conversation's plan cards read the list the panel reads (chat-elements KD-2). */}
              <ChatTasksContext value={chatTasks}>
                <MainView />
              </ChatTasksContext>
            </div>
          </div>
        </>
      )}
    </WorkspaceLayout>
  );
}

/**
 * The open panel's content over the conversation's store; mounted only while the panel is shown, so a panel saved
 * hidden reads nothing (feed-widgets AC-08.3). `feed` is null on `/` before the first message.
 */
function PanelContent({
  feed,
  chatTasks,
  onHide,
}: {
  feed: FeedStore | null;
  chatTasks: ChatTasks;
  onHide: () => void;
}) {
  return (
    <FeedProvider feed={feed}>
      <PanelContentData chatTasks={chatTasks} onHide={onHide} />
    </FeedProvider>
  );
}

function PanelContentData({
  chatTasks,
  onHide,
}: {
  chatTasks: ChatTasks;
  onHide: () => void;
}) {
  const { panel } = useShellServices();
  const threadId = useStore(panel, (state) => state.threadId);
  const documents = useThreadDocuments(threadId);
  const target = useStore(panel, (state) => state.place);
  const conversationProject = useConversationProject();
  const projectId =
    threadId === null ? projectIdOfTarget(target) : conversationProject;
  // A new chat's id is reserved before the server has the conversation: until its first read nothing else finds it.
  const saved = useFeedSelector(({ view }) => view !== null, false);
  const place = useMemo(() => {
    if (threadId !== null) return saved ? { threadId } : null;
    return projectId == null ? {} : { projectId };
  }, [threadId, saved, projectId]);
  const plugins = usePluginActions();
  const run = useFeedSelector(selectRun, null);
  const focus = useFeedSelector(selectFocus, null);
  return (
    <PanelTabs
      data={{
        threadId,
        place,
        projectId,
        chatTasks,
        documents,
        plugins,
        run,
        focus,
      }}
      onHide={onHide}
    />
  );
}

/**
 * First stop in the Tab order; visible only while focused. The panel, the library and the schedules have no composer: there
 * it leads to the screen's `h1`.
 */
function SkipLink() {
  const t = useTranslations('shell.skipLink');
  const route = parseShellRoute(useAppPath());
  const panel = isPageRoute(route) && !isChatRoute(route);
  const target: FocusTarget = panel ? 'page-title' : 'composer';
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    event.preventDefault();
    document
      .querySelector<HTMLElement>(`[data-shell-focus="${target}"]`)
      ?.focus();
  };

  return (
    <a
      href={panel ? '#page-title' : '#composer'}
      onClick={onClick}
      className="bg-background text-foreground sr-only z-50 rounded-md px-3 py-2 text-ui font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
    >
      {panel ? t('content') : t('message')}
    </a>
  );
}

/**
 * Any 403 `ADMIN_REQUIRED` inside the shell takes the administrator right away from the shared
 * `CurrentUser` (KD-2), so the panel, its sidebar and its menu item disappear at once. Mounted inside
 * the runtime provider because it needs the shell services; `lib/api` never imports `CurrentUser`.
 */
function AdminRightWatch() {
  const { currentUser } = useShellServices();
  useEffect(() => {
    setAdminRequiredHandler(() => currentUser.revokeAdmin());
    return () => setAdminRequiredHandler(null);
  }, [currentUser]);
  return null;
}

/**
 * A conversation or a project answered "not found" leaves the screen, whichever request asked, and the history is read
 * again when one is closed or comes back.
 */
function NotFoundWatch() {
  const aui = useAui();
  const services = useShellServices();
  const { status, feeds, panel, currentUser } = services;
  const { mainRemoteId } = useMainViewState();
  useEffect(
    () =>
      watchNotFound({
        status,
        feedOf: feeds.known,
        openThreadIds: () =>
          [mainRemoteId, besideTabOf(panel.getState())?.threadId].filter(
            (id) => id !== undefined,
          ),
        isAssistant: currentUser.isAssistant,
        refreshProjects: () => void services.projects.refresh(),
      }),
    [status, feeds, panel, currentUser, services, mainRemoteId],
  );
  useEffect(() => {
    const reads = createCoalescedRunner(() => aui.threads.reload(), {
      minIntervalMs: 0,
    });
    const stop = status.subscribe((state, before) => {
      if (closedOf(state) === closedOf(before)) return;
      reads.request().catch(() => undefined);
      services.notificationCentre.refresh();
    });
    return () => {
      stop();
      reads.cancel();
    };
  }, [aui, status, services]);
  return null;
}

/** The conversations and projects found closed, as one comparable text. */
const closedOf = ({
  history,
  closedProjects,
}: Pick<ShellStatusState, 'history' | 'closedProjects'>): string =>
  [
    ...Object.keys(closedProjects),
    ...Object.keys(history).filter((id) => history[id] === 'not_found'),
  ].join();

/**
 * Every 401 inside the shell ends the session of the page (DC-13). The handler is checked when a response arrives, so
 * the requests other children start in their own effects are covered too.
 */
function SessionWatch() {
  const { onSessionEnd } = useAppPlatform();
  useEffect(() => {
    setUnauthorizedHandler(onSessionEnd);
    return () => setUnauthorizedHandler(null);
  }, [onSessionEnd]);
  return null;
}

/** The browser's zone reaches the server when it differs from the user's (turn-context KD-7). */
function ShellTimeZoneSync() {
  const { currentUser, live } = useShellServices();
  return <TimeZoneSync currentUser={currentUser} live={live} />;
}

/** The shell's only polite live region (design-web.md). */
function ShellAnnouncer() {
  const { announcer } = useShellServices();
  return <Announcer announcer={announcer} />;
}

/** The shell's keyboard shortcuts (history-organisation KD-4); they need the shell actions, so they mount inside the runtime provider. */
function GlobalShortcuts() {
  useGlobalShortcuts();
  return null;
}

/**
 * history-organisation KD-3, Flow 3: a conversation opened by a message address reads `m` once and drops it from the
 * address, so a reload does not repeat it; a valid `seq` becomes the conversation feed's target. A `seq` the
 * conversation lacks opens it unmarked: the feed finds nothing to mark.
 */
function MessageLinkTarget() {
  const route = parseShellRoute(useAppPath());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const { feedTargets } = useShellServices();
  const { address, replaceAddress } = useAppPlatform();

  useEffect(() => {
    if (threadId === undefined) return;
    const url = new URL(address(), window.location.origin);
    if (!url.searchParams.has(MESSAGE_PARAM)) return;
    const seq = messageSeqOf(url.searchParams);
    url.searchParams.delete(MESSAGE_PARAM);
    replaceAddress(`${url.pathname}${url.search}${url.hash}`);
    if (seq === null) return;
    feedTargets.open({
      kind: 'place',
      source: { kind: 'thread', threadId },
      seq,
      callId: null,
      opener: { kind: 'link' },
    });
  }, [threadId, feedTargets, address, replaceAddress]);

  return null;
}

/** The shell's one listener that turns live events into notifications. */
function AttentionNotifications() {
  const { live, currentUser, apiClient } = useShellServices();
  const logger = useLogger();
  const user = useStore(currentUser, (state) => state.user);
  const route = parseShellRoute(useAppPath());
  const openThreadId = route.kind === 'chat' ? route.threadId : undefined;
  useAttentionNotifications({
    live,
    openThreadId,
    user,
    getThread: apiClient.getThread,
    openPath: useOpenPath(),
    logger,
  });
  return null;
}

/**
 * The header and the connection strip. Below 768 px they lie over the scrolling page (HD-01): their height is the
 * page's top inset `--page-top`, which the page container and the feed add above their content.
 */
function PageTop({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const top = ref.current;
    const page = top?.parentElement;
    if (!top || !page) return;
    const observer = new ResizeObserver(() =>
      page.style.setProperty('--page-top', `${top.offsetHeight}px`),
    );
    observer.observe(top);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className="shrink-0 max-md:absolute max-md:inset-x-0 max-md:top-0 max-md:z-20"
    >
      {children}
    </div>
  );
}

/**
 * CN-01: a 32 px strip under the header while the stream is `lost`. It appears and leaves without
 * animation and announces nothing itself — `LiveStore` speaks through the `Announcer`.
 */
function ConnectionBar({ live }: { live: LiveStore }) {
  const t = useTranslations('shell');
  const lost = useStore(live, (state) => state.connection === 'lost');
  if (!lost) return null;
  return (
    <div className="bg-muted text-foreground flex h-8 w-full shrink-0 items-center gap-2 px-4 text-ui">
      <CloudOff aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{t('connectionLost')}</span>
    </div>
  );
}
