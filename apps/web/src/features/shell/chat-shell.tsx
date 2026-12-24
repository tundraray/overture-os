'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { CloudOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels';
import { useAuiState } from '@assistant-ui/react';
import { useStore } from 'zustand';
import { AgentFeedProvider } from '@/features/chat/feed/agent-feed-provider';
import { LocaleSync } from '@/i18n/locale-sync';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from '@/components/ui/sidebar';
import { useGlobalShortcuts } from '@/features/shell/use-global-shortcuts';
import { useLeaveGuardHistory } from '@/features/shell/use-leave-guard-history';
import {
  PANEL_BESIDE_QUERY,
  useMediaQuery,
} from '@/features/shell/use-media-query';
import {
  setAdminRequiredHandler,
  setUnauthorizedHandler,
} from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { watchOtherUser } from '@/features/auth/other-user-watch';
import { redirectToLogin } from '@/features/auth/session-redirect';
import {
  FeedProvider,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { useThreadDocuments } from '@/features/chat/cards/notepad-document';
import type { FocusTarget } from '@/lib/focus';
import type { LiveStore, OpenEventSource } from '@/lib/live/live-store';
import {
  isPageRoute,
  MESSAGE_PARAM,
  messageSeqOf,
  parseShellRoute,
  type ShellRoute,
} from '@/lib/shell-route';
import { Announcer } from '@/components/announcer';
import { AppSidebar } from './app-sidebar';
import { ChatHeader } from './chat-header';
import { ChatRuntimeProvider } from './chat-runtime-provider';
import { ConversationFind } from './conversation-find';
import { DocumentTitle } from './document-title';
import { LeaveGuardDialog } from './leave-guard-dialog';
import { MainView } from './main-view';
import {
  useConversationFeed,
  useMainViewState,
} from '@/lib/shell/main-view-state';
import { PanelTabs } from './workspace/panel-tabs';
import { CommandPalette } from './palette/command-palette';
import { ShortcutsDialog } from './palette/shortcut-keys';
import { Tour } from './tour';
import { selectFocus, selectRun, useChatTasks } from './workspace/schema-panel';
import { ChatTasksContext, type ChatTasks } from '@/lib/shell/chat-tasks';
import { useShellServices } from '@/lib/shell/shell-services';
import { ThemeSync } from './theme-sync';
import { TimeZoneSync } from './time-zone-sync';
import { useAttentionNotifications } from './notifications/use-attention-notifications';
import { PushConnection } from './notifications/push-connection';
import { AttentionIcon } from './attention-icon';
import { NotificationCentreWatch } from './notification-bell';
import {
  FEED_MIN_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from '@/lib/shell/sidebar-settings';
import {
  WORKSPACE_DEFAULT_SIZE,
  WORKSPACE_HANDLE_PX,
  WORKSPACE_MIN_WIDTH_PX,
  WORKSPACE_PANEL_ID,
  WorkspaceDrawer,
  WorkspacePanel,
  toggleElement,
} from './workspace/workspace-panel';
import { WORKSPACE_ID } from '@/lib/shell/panel-store';
import { PageHeaderSlotProvider } from '@/components/page-header';

type ChatShellProps = {
  /** Sidebar state read by the `(chat)` layout from the `sidebar_state` cookie: the first frame matches it. */
  defaultSidebarOpen: boolean;
  /** Sidebar width read by the `(chat)` layout from the `sidebar_width` cookie, within 240–460. */
  defaultSidebarWidth: number;
  /** Opens the live stream; the `(chat)` layout leaves it out, only the test harness passes one. */
  openEventSource?: OpenEventSource;
  /** Whole-tab navigation of the shell services; the `(chat)` layout leaves it out, only the test harness passes one. */
  location?: Pick<Location, 'assign'>;
  children: ReactNode;
};

/**
 * SH-01: on the full height of the dynamic viewport, from 768 px the frame SH-02 — the rail, the sidebar card and the
 * content card with the header in the chrome row above it; below 768 px the main area over the shelf.
 */
export function ChatShell({
  defaultSidebarOpen,
  defaultSidebarWidth,
  openEventSource,
  location,
  children,
}: ChatShellProps) {
  // Every 401 inside the shell leaves for /login (DC-13). The handler is checked when a response
  // arrives, so the requests children start in their own effects are covered too.
  useEffect(() => {
    setUnauthorizedHandler((code) => redirectToLogin(code));
    return () => setUnauthorizedHandler(null);
  }, []);

  return (
    <SidebarProvider
      defaultOpen={defaultSidebarOpen}
      defaultWidth={defaultSidebarWidth}
    >
      <ChatRuntimeProvider
        openEventSource={openEventSource}
        location={location}
      >
        <AdminRightWatch />
        <OtherUserWatch />
        <ShellLocaleSync />
        <ShellThemeSync />
        <ShellTimeZoneSync />
        <ShellAnnouncer />
        <GlobalShortcuts />
        <MessageLinkTarget />
        <LeaveGuard />
        <AttentionNotifications />
        <PushConnection />
        <AttentionIcon />
        <NotificationCentreWatch />
        <SkipLink />
        <AppSidebar />
        <PageHeaderSlotProvider>
          <ShellMain>{children}</ShellMain>
        </PageHeaderSlotProvider>
        <CloseShelfOnDesktop />
      </ChatRuntimeProvider>
    </SidebarProvider>
  );
}

/**
 * The main area: the chat panel and the panel of tabs (WS-01…WS-03, feed-widgets FW-01) — beside the feed while
 * open from 1024 px, the right shelf below it. Only the user's actions open the panel (feed-widgets Invariant 1);
 * off a conversation's route it is not shown, and its state in the conversation does not change. The open panel's width narrows the sidebar first (D-18); where even a 240 px
 * sidebar leaves no room for the panel at its minimum, the sidebar folds for the time the panel stays open, without
 * touching the saved cookies (Invariant 1).
 */
function ShellMain({ children }: { children: ReactNode }) {
  const route = parseShellRoute(usePathname());
  // Agent, panel and library routes have no panel (feed-widgets UXRD FW-09): its button is hidden.
  const workspaceAllowed = route.kind === 'chat';
  const { live, panel } = useShellServices();
  const workspaceOpen = useStore(panel, (state) => state.open);
  // The dragged width lives for the tab session only.
  const [workspaceSize, setWorkspaceSize] = useState<number>();
  const desktop = useMediaQuery(PANEL_BESIDE_QUERY);
  const workspaceVisible = workspaceOpen && desktop && workspaceAllowed;
  const {
    open: sidebarOpen,
    setOpen: setSidebarOpen,
    setWorkspaceWidth,
    roomBeside,
    isMobile,
    openMobile,
  } = useSidebar();
  const sidebarOpenRef = useRef(sidebarOpen);
  const sidebarFoldedRef = useRef(false);
  const feed = useConversationFeed();
  // Every conversation's plan cards read its list; the tab «Plan» is left out of a run's conversation (KD-6).
  const chatTasks = useChatTasks(workspaceAllowed ? feed : null);

  // The panel follows the conversation on screen: its saved tabs come back (feed-widgets KD-3, Flow 1).
  const { mainRemoteId } = useMainViewState();
  const mainItemId = useAuiState((s) => s.threadListItem.id);
  useEffect(() => {
    panel.showThread(mainRemoteId ?? null, mainItemId);
  }, [panel, mainRemoteId, mainItemId]);

  const hidePanel = useCallback((): void => {
    if (panel.getState().open) panel.toggle();
  }, [panel]);

  // Even a 240 px sidebar leaves the panel less than its minimum beside the feed.
  const noRoomForBoth = useCallback(
    (): boolean =>
      roomBeside(WORKSPACE_MIN_WIDTH_PX + WORKSPACE_HANDLE_PX) <
      SIDEBAR_MIN_WIDTH,
    [roomBeside],
  );

  // The user expanding the sidebar while the panel folded it takes the fold over; with no room for both the panel
  // closes, since the user chose the sidebar (SB-12).
  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (!sidebarOpen || !sidebarFoldedRef.current) return;
    sidebarFoldedRef.current = false;
    if (noRoomForBoth()) hidePanel();
  }, [sidebarOpen, noRoomForBoth, hidePanel]);

  // Whoever opened the panel (the header, a card, the menu «+»), and however narrow the window gets
  // while it stays open, it folds a sidebar that leaves no room.
  useEffect(() => {
    if (!workspaceVisible) {
      if (sidebarFoldedRef.current) {
        sidebarFoldedRef.current = false;
        setSidebarOpen(true, { persist: false });
      }
      return;
    }
    const foldWithoutRoom = (): void => {
      if (sidebarOpenRef.current && noRoomForBoth()) {
        setSidebarOpen(false, { persist: false });
        sidebarFoldedRef.current = true;
      }
    };
    foldWithoutRoom();
    window.addEventListener('resize', foldWithoutRoom);
    return () => window.removeEventListener('resize', foldWithoutRoom);
  }, [workspaceVisible, setSidebarOpen, noRoomForBoth]);

  const workspaceShelfOpen = workspaceOpen && workspaceAllowed && !desktop;

  // Esc on the shelf: back to the button that opened the selected tab while it is on screen, else the panel button.
  const returnFocusElement = (): HTMLElement | false | null => {
    // An outline row closed the shelf and put focus on its message in the feed: it stays there (DC-13). The shelf may
    // already be out of the page when this is asked; focus still on an element then is outside it.
    const active = document.activeElement;
    const shelf = document.getElementById(WORKSPACE_ID);
    if (
      active !== null &&
      active !== document.body &&
      !(shelf?.contains(active) ?? false)
    )
      return false;
    const key = panel.getState().selected;
    return (key === null ? null : panel.openerOf(key)) ?? toggleElement();
  };

  // «×» or the panel button hides the panel: focus goes to the panel button (chat-shell, «Порядок фокуса»);
  // the resize library moves focus to its handle while the panel goes, so it is put back explicitly.
  const closeWorkspace = (): void => {
    hidePanel();
    toggleElement()?.focus();
  };

  const toggleWorkspace = (): void => {
    if (workspaceOpen) closeWorkspace();
    else panel.toggle();
  };

  const rememberWorkspaceSize = (
    layout: Layout,
    meta: LayoutChangedMeta,
  ): void => {
    const size = layout[WORKSPACE_PANEL_ID];
    if (meta.isUserInteraction && size !== undefined && size > 0)
      setWorkspaceSize(size);
  };

  return (
    <SidebarInset
      className="min-h-0 min-w-0"
      shelf={
        isMobile && openMobile
          ? 'left'
          : workspaceShelfOpen
            ? 'right'
            : undefined
      }
    >
      <ResizablePanelGroup
        orientation="horizontal"
        onLayoutChanged={rememberWorkspaceSize}
      >
        <ResizablePanel
          id="chat"
          minSize={`${FEED_MIN_WIDTH}px`}
          className="flex flex-col"
          style={{ overflow: 'hidden' }}
        >
          <RouteFeedProvider route={route}>
            <DocumentTitle />
            <div className="relative flex min-h-0 flex-1 flex-col">
              <PageTop>
                <ChatHeader
                  workspaceOpen={workspaceOpen && workspaceAllowed}
                  onToggleWorkspace={toggleWorkspace}
                />
                <ConnectionBar live={live} />
              </PageTop>
              {/* EL-10: the find bar's anchor right under the header, so the bar does not scroll with the feed. */}
              {route.kind === 'chat' && (
                <div className="@container relative h-0 shrink-0">
                  <ConversationFind />
                </div>
              )}
              <div className="min-h-0 flex-1">
                {/* The main conversation's plan cards read the list the panel reads (chat-elements KD-2). */}
                <ChatTasksContext value={chatTasks}>
                  <MainView />
                </ChatTasksContext>
              </div>
            </div>
          </RouteFeedProvider>
        </ResizablePanel>
        {workspaceVisible && (
          <WorkspacePanel
            defaultSize={
              workspaceSize === undefined
                ? WORKSPACE_DEFAULT_SIZE
                : `${workspaceSize}%`
            }
            onClose={closeWorkspace}
            onWidthChange={setWorkspaceWidth}
          >
            <PanelContent
              feed={feed}
              chatTasks={chatTasks}
              onHide={closeWorkspace}
            />
          </WorkspacePanel>
        )}
      </ResizablePanelGroup>
      {workspaceAllowed && !desktop && (
        <WorkspaceDrawer
          open={workspaceOpen}
          onClose={hidePanel}
          returnFocus={returnFocusElement}
        >
          <PanelContent feed={feed} chatTasks={chatTasks} onHide={hidePanel} />
        </WorkspaceDrawer>
      )}
      <CommandPalette feed={feed} chatTasks={chatTasks} />
      <ShortcutsDialog />
      <Tour />
      {children}
    </SidebarInset>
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
  const run = useFeedSelector(selectRun, null);
  const focus = useFeedSelector(selectFocus, null);
  return (
    <PanelTabs
      data={{ threadId, chatTasks, documents, run, focus }}
      onHide={onHide}
    />
  );
}

/**
 * On an agent page the header, the screen and the tab title read one agent store (plan Note 4), keyed by
 * the agent so another agent gets a fresh one. It wraps the chat panel only: the sidebar is not remounted
 * when the route moves between a conversation and an agent.
 */
function RouteFeedProvider({
  route,
  children,
}: {
  route: ShellRoute;
  children: ReactNode;
}) {
  if (route.kind !== 'agent') return children;
  return (
    <AgentFeedProvider key={route.agentId} agentId={route.agentId}>
      {children}
    </AgentFeedProvider>
  );
}

/**
 * First stop in the Tab order; visible only while focused. The panel, the library and the schedules have no composer: there
 * it leads to the screen's `h1`.
 */
function SkipLink() {
  const t = useTranslations('shell.skipLink');
  const panel = isPageRoute(parseShellRoute(usePathname()));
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

/** A tab left open by a user leaves for /login, as on a 401, once another user has signed in to this browser. */
function OtherUserWatch() {
  const { currentUser } = useShellServices();
  useEffect(
    () =>
      watchOtherUser({
        currentUser,
        onOtherUser: () => {
          logger.info('session: another user signed in to this browser');
          redirectToLogin(undefined);
        },
      }),
    [currentUser],
  );
  return null;
}

/** A choice made on another device takes over the page language after the user is read (i18n DC-3). */
function ShellLocaleSync() {
  const { currentUser } = useShellServices();
  return <LocaleSync currentUser={currentUser} />;
}

/** A theme changed on another device or in the organisation takes over the page after the user is read (theming KD-4). */
function ShellThemeSync() {
  const { currentUser } = useShellServices();
  return <ThemeSync currentUser={currentUser} />;
}

/** The browser's zone reaches the server when it differs from the user's (turn-context KD-7). */
function ShellTimeZoneSync() {
  const { currentUser } = useShellServices();
  return <TimeZoneSync currentUser={currentUser} />;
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
  const route = parseShellRoute(usePathname());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const { feedTargets } = useShellServices();

  useEffect(() => {
    if (threadId === undefined) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(MESSAGE_PARAM)) return;
    const seq = messageSeqOf(url.searchParams);
    url.searchParams.delete(MESSAGE_PARAM);
    // `null`, not the current state: Next's router takes an outside replace into its own address only without its marker.
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    if (seq === null) return;
    feedTargets.open({
      kind: 'place',
      source: { kind: 'thread', threadId },
      seq,
      callId: null,
      opener: { kind: 'link' },
    });
  }, [threadId, feedTargets]);

  return null;
}

/** KD-4: closing the tab and "Back" while unsaved changes are held, and the one MC-11 dialog of the shell. */
function LeaveGuard() {
  useLeaveGuardHistory();
  return <LeaveGuardDialog />;
}

/** live-feed KD-5: the shell's one listener that turns `attention` into a browser notification. */
function AttentionNotifications() {
  useAttentionNotifications();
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
 * Crossing to ≥ 768 px closes the shelf, so it does not reopen by itself when the window narrows again; the sidebar
 * stands in the frame as saved (Invariant 4).
 */
function CloseShelfOnDesktop() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    if (!isMobile && openMobile) setOpenMobile(false);
  }, [isMobile, openMobile, setOpenMobile]);
  return null;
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
