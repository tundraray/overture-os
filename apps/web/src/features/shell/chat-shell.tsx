'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { RecordFocusAction } from '@overture-os/contracts';
import { usePathname } from 'next/navigation';
import { CloudOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels';
import { useStore } from 'zustand';
import { AgentFeedProvider } from '@/features/agents/agent-feed-provider';
import { LocaleSync } from '@/i18n/locale-sync';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from '@/components/ui/sidebar';
import { useGlobalShortcuts } from '@/features/shell/use-global-shortcuts';
import { useLeaveGuardHistory } from '@/features/shell/use-leave-guard-history';
import { useMediaQuery } from '@/features/shell/use-media-query';
import {
  setAdminRequiredHandler,
  setUnauthorizedHandler,
} from '@/lib/api/api-request';
import { redirectToLogin } from '@/features/auth/session-redirect';
import { useFeedStoreSelector } from '@/features/chat/feed/feed-context';
import type { FeedState, FeedStore } from '@/features/chat/feed/feed-store';
import { selectThreadId } from '@/features/chat/feed/to-feed';
import type { FocusTarget } from '@/lib/focus';
import {
  asideOf,
  asideOnScreen,
} from '@/features/shell/workspace/workspace-store';
import type { LiveStore, OpenEventSource } from '@/lib/live/live-store';
import {
  isPageRoute,
  parseShellRoute,
  type ShellRoute,
} from '@/lib/shell-route';
import { Announcer } from './announcer';
import { AppSidebar } from './app-sidebar';
import { asideReturnElement } from './workspace/aside-chat';
import { ChatHeader } from './chat-header';
import { ChatRuntimeProvider } from './chat-runtime-provider';
import { DocumentTitle } from './document-title';
import { LeaveGuardDialog } from './leave-guard-dialog';
import { MainView, useConversationFeed } from './main-view';
import {
  SchemaPanel,
  useChatTasks,
  type ChatTasks,
} from './workspace/schema-panel';
import { useShellServices } from './shell-actions';
import { ThemeSync } from './theme-sync';
import { useAttentionNotifications } from './notifications/use-attention-notifications';
import { FEED_MIN_WIDTH, SIDEBAR_MIN_WIDTH } from './sidebar-settings';
import {
  WORKSPACE_DEFAULT_SIZE,
  WORKSPACE_HANDLE_PX,
  WORKSPACE_MIN_WIDTH_PX,
  WORKSPACE_PANEL_ID,
  WorkspaceDrawer,
  WorkspacePanel,
  toggleElement,
} from './workspace/workspace-panel';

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
        <ShellLocaleSync />
        <ShellThemeSync />
        <ShellAnnouncer />
        <GlobalShortcuts />
        <LeaveGuard />
        <AttentionNotifications />
        <SkipLink />
        <AppSidebar />
        <ShellMain>{children}</ShellMain>
        <CloseShelfOnDesktop />
      </ChatRuntimeProvider>
    </SidebarProvider>
  );
}

/** Focus actions that open the panel by themselves from 1024 px (deep-agents UXRD KD-7); a read, a delete or a start does not. */
const OPENING_ACTIONS: ReadonlySet<RecordFocusAction> = new Set([
  'created',
  'changed',
]);

/**
 * The main area: the chat panel and the diagram panel (WS-01…WS-03, deep-agents DA-12) — beside the feed while
 * open from 1024 px, the right shelf below it. The open panel's width narrows the sidebar first (D-18); where even a 240 px
 * sidebar leaves no room for the panel at its minimum, the sidebar folds for the time the panel stays open, without
 * touching the saved cookies (Invariant 1).
 */
function ShellMain({ children }: { children: ReactNode }) {
  const route = parseShellRoute(usePathname());
  // Agent, panel and library routes have no diagram (UXRD KD-1): its button is hidden and an open panel closes.
  const workspaceAllowed = route.kind === 'chat';
  const { live, workspace } = useShellServices();
  const workspaceOpen = useStore(workspace, (state) => state.open);
  // The dragged width lives for the tab session only.
  const [workspaceSize, setWorkspaceSize] = useState<number>();
  const desktop = useMediaQuery('(min-width: 1024px)');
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
  // A test run's or a training's own conversation: no "Tasks", and the panel never opens by itself (KD-6).
  const runRoot = useFeedStoreSelector(
    feed,
    (state) => state.view?.training?.isRoot === true,
    false,
  );
  const chatTasks = useChatTasks(workspaceAllowed && !runRoot ? feed : null);
  const threadId = useFeedStoreSelector(
    feed,
    (state) => selectThreadId(state.view),
    null,
  );
  const asideShown = useStore(workspace, (state) =>
    asideOnScreen(state, threadId),
  );

  // Even a 240 px sidebar leaves the panel less than its minimum beside the feed.
  const noRoomForBoth = useCallback(
    (): boolean =>
      roomBeside(WORKSPACE_MIN_WIDTH_PX + WORKSPACE_HANDLE_PX) <
      SIDEBAR_MIN_WIDTH,
    [roomBeside],
  );

  // The user expanding the sidebar while the panel folded it takes the fold over; with no room for both the panel
  // closes, since the employee chose the sidebar (SB-12).
  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (!sidebarOpen || !sidebarFoldedRef.current) return;
    sidebarFoldedRef.current = false;
    if (noRoomForBoth()) workspace.close();
  }, [sidebarOpen, noRoomForBoth, workspace]);

  useEffect(() => {
    if (!workspaceAllowed) workspace.close();
  }, [workspaceAllowed, workspace]);

  // Whoever opened the panel (the header, a record card, a record change), and however narrow the window gets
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

  // Closed on the side chat, focus goes back to where it was asked (improvements UXRD Accessibility).
  const returnFocusElement = (): HTMLElement | null => {
    const state = workspace.getState();
    const aside = asideOf(state, threadId);
    return state.tab === 'aside' && aside !== null
      ? asideReturnElement(aside)
      : toggleElement();
  };

  const closeWorkspace = (): void => {
    const target = returnFocusElement();
    workspace.close();
    target?.focus();
  };

  const toggleWorkspace = (): void => {
    if (workspaceOpen) closeWorkspace();
    else workspace.show();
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
      {workspaceAllowed && feed !== null && !runRoot && (
        <SchemaAutoOpen feed={feed} chatTasks={chatTasks} desktop={desktop} />
      )}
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
              <div className="min-h-0 flex-1">
                <MainView />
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
            run={runRoot}
            aside={asideShown}
          >
            <SchemaPanel
              feed={feed}
              chatTasks={chatTasks}
              onClose={closeWorkspace}
            />
          </WorkspacePanel>
        )}
      </ResizablePanelGroup>
      {workspaceAllowed && !desktop && (
        <WorkspaceDrawer
          open={workspaceOpen}
          onClose={() => workspace.close()}
          returnFocus={returnFocusElement}
          run={runRoot}
          aside={asideShown}
        >
          <SchemaPanel
            feed={feed}
            chatTasks={chatTasks}
            onClose={() => workspace.close()}
          />
        </WorkspaceDrawer>
      )}
      {children}
    </SidebarInset>
  );
}

type SchemaAutoOpenProps = {
  feed: FeedStore;
  chatTasks: ChatTasks;
  desktop: boolean;
};

/**
 * deep-agents UXRD KD-7, DA-12: from 1024 px the panel opens by itself — on "Diagram" when the conversation's focus
 * moves to a new event that created or changed a record, on "Tasks" when the conversation gets its first task.
 * What the conversation already had when it was opened is not an event, and after «×» the panel waits for the
 * next one. An open side chat keeps the panel on "Aside" (improvements KD-1). Focus stays in the feed; below 1024 px nothing opens and no tab is switched, so the drawer never covers
 * the conversation.
 */
function SchemaAutoOpen({ feed, chatTasks, desktop }: SchemaAutoOpenProps) {
  const { workspace } = useShellServices();
  const desktopRef = useRef(desktop);
  useEffect(() => {
    desktopRef.current = desktop;
  }, [desktop]);

  useEffect(() => {
    // undefined until the conversation's first read: what it shows then happened before this visit.
    let seen: string | null | undefined;
    const check = ({ view }: FeedState): void => {
      if (view?.kind !== 'thread') return;
      const onAside = asideOnScreen(workspace.getState(), view.threadId);
      const focus = view.focus;
      const key =
        focus === null ? null : `${focus.recordId}|${focus.action}|${focus.at}`;
      if (seen === undefined || key === seen) {
        seen = key;
        return;
      }
      seen = key;
      if (
        focus !== null &&
        OPENING_ACTIONS.has(focus.action) &&
        desktopRef.current &&
        !onAside
      ) {
        workspace.show({ tab: 'schema' });
      }
    };
    check(feed.getState());
    return feed.subscribe(check);
  }, [feed, workspace]);

  // The tab "Tasks" as the last read of this root showed it; the first read only records it.
  const { rootAgentId, tasks, tabShown } = chatTasks;
  const threadId = useFeedStoreSelector(
    feed,
    (state) => selectThreadId(state.view),
    null,
  );
  const read = tasks.status === 'ready' && rootAgentId !== null;
  const seenTab = useRef<{ rootAgentId: string; tabShown: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!read || rootAgentId === null) return;
    const before = seenTab.current;
    seenTab.current = { rootAgentId, tabShown };
    if (
      before?.rootAgentId === rootAgentId &&
      !before.tabShown &&
      tabShown &&
      desktopRef.current &&
      !asideOnScreen(workspace.getState(), threadId)
    ) {
      workspace.show({ tab: 'tasks' });
    }
  }, [read, rootAgentId, tabShown, workspace, threadId]);

  return null;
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
      className="bg-background text-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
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

/** A choice made on another device takes over the page language after the employee is read (i18n DC-3). */
function ShellLocaleSync() {
  const { currentUser } = useShellServices();
  return <LocaleSync currentUser={currentUser} />;
}

/** A theme changed on another device or in the organisation takes over the page after the employee is read (theming KD-4). */
function ShellThemeSync() {
  const { currentUser } = useShellServices();
  return <ThemeSync currentUser={currentUser} />;
}

/** The shell's only polite live region (design-web.md). */
function ShellAnnouncer() {
  const { announcer } = useShellServices();
  return <Announcer announcer={announcer} />;
}

/** Ctrl/⌘+Shift+O → "New chat"; needs the shell actions, so it mounts inside the runtime provider. */
function GlobalShortcuts() {
  useGlobalShortcuts();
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
    <div className="bg-muted text-foreground flex h-8 w-full shrink-0 items-center gap-2 px-4 text-sm">
      <CloudOff aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{t('connectionLost')}</span>
    </div>
  );
}
