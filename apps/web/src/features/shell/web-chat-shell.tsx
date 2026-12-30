'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import {
  parseShellRoute,
  projectSidebarOf,
  type OpenEventSource,
} from '@overture-os/client';
import {
  ChatShell,
  useAppPath,
  useAppPlatform,
  useShellServices,
  useSidebar,
} from '@overture-os/ui';

import { SidebarProvider } from '@/components/ui/sidebar';
import { watchOtherUser } from '@/features/auth/other-user-watch';
import { logger } from '@/lib/logger';
import {
  SIDEBAR_PROJECT_COOKIE,
  type SidebarProject,
} from '@/lib/shell/sidebar-settings';

import { createWebShellServices } from './create-web-shell-services';
import { PushConnection } from './notifications/push-connection';
import { usePushNotifications } from './notifications/use-push-notifications';
import { ThemeSync } from './theme-sync';
import { useLeaveGuardHistory } from './use-leave-guard-history';
import { WebAppPlatform } from './web-app-platform';

type WebChatShellProps = {
  /** Sidebar state read by the `(chat)` layout from the `sidebar_state` cookie: the first frame matches it. */
  defaultSidebarOpen: boolean;
  /** Sidebar width read by the `(chat)` layout from the `sidebar_width` cookie, within 240–460. */
  defaultSidebarWidth: number;
  /** The project of the address with its marked sidebar settings, from the `sidebar_project` cookie. */
  defaultSidebarProject?: SidebarProject | null;
  /** Opens the live stream; the `(chat)` layout leaves it out, only the test harness passes one. */
  openEventSource?: OpenEventSource;
  /** Whole-tab navigation of the shell services; the `(chat)` layout leaves it out, only the test harness passes one. */
  location?: Pick<Location, 'assign'>;
  children: ReactNode;
};

/** The shared shell in the browser: its services, the sidebar's cookies and what only a browser tab watches. */
export function WebChatShell({
  defaultSidebarOpen,
  defaultSidebarWidth,
  defaultSidebarProject = null,
  openEventSource,
  location,
  children,
}: WebChatShellProps) {
  const [services] = useState(() =>
    createWebShellServices({ openEventSource, location }),
  );

  return (
    <SidebarProvider
      defaultOpen={defaultSidebarOpen}
      defaultWidth={defaultSidebarWidth}
      defaultProject={defaultSidebarProject}
    >
      <WebAppPlatform services={services}>
        <ChatShell
          services={services}
          appWatches={
            <>
              <OtherUserWatch />
              <ShellThemeSync />
              <ProjectSidebarCookie drawnWith={defaultSidebarProject} />
              <LeaveGuardHistory />
              <PushNotifications />
              <PushConnection />
            </>
          }
        >
          {children}
        </ChatShell>
      </WebAppPlatform>
    </SidebarProvider>
  );
}

/** A tab left open by a user leaves for /login, as on a 401, once another user has signed in to this browser. */
function OtherUserWatch() {
  const { currentUser } = useShellServices();
  const { onSessionEnd } = useAppPlatform();
  useEffect(
    () =>
      watchOtherUser({
        currentUser,
        onOtherUser: () => {
          logger.info('session: another user signed in to this browser');
          onSessionEnd(undefined);
        },
      }),
    [currentUser, onSessionEnd],
  );
  return null;
}

/** A theme changed on another device or in the organisation takes over the page after the user is read (theming KD-4). */
function ShellThemeSync() {
  const { currentUser } = useShellServices();
  return <ThemeSync currentUser={currentUser} />;
}

/**
 * Keeps the marked sidebar settings of the project on screen for the next load of its address by the same employee; the
 * settings another one left in the browser are dropped.
 */
function ProjectSidebarCookie({
  drawnWith,
}: {
  drawnWith: SidebarProject | null;
}) {
  const { settings } = useSidebar();
  const { currentUser } = useShellServices();
  const userId = useStore(currentUser, ({ user }) => user?.id);
  const path = useAppPath();
  const id = useStore(settings, (state) => state.projectId);
  const { marked } = useStore(settings, projectSidebarOf);
  useEffect(() => {
    if (drawnWith === null || userId === undefined) return;
    const { projects } = settings.getState();
    if (
      drawnWith.userId !== userId &&
      projects[drawnWith.id]?.marked === drawnWith.marked
    )
      settings.receive(drawnWith.id, {});
  }, [drawnWith, userId, settings]);
  useEffect(() => {
    if (id === null || userId === undefined) return;
    if (Object.keys(marked).length === 0) return;
    const value = encodeURIComponent(JSON.stringify({ userId, id, marked }));
    const secure = location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `${SIDEBAR_PROJECT_COOKIE}=${value}; path=${path}; samesite=lax${secure}`;
    return () => {
      document.cookie = `${SIDEBAR_PROJECT_COOKIE}=; path=${path}; max-age=0`;
    };
  }, [userId, id, marked, path]);
  return null;
}

/** KD-4: closing the tab and "Back" while unsaved changes are held. */
function LeaveGuardHistory() {
  useLeaveGuardHistory();
  return null;
}

/** The push shown by the service worker: the permission, the opened conversation's push and a click on one. */
function PushNotifications() {
  const route = parseShellRoute(useAppPath());
  usePushNotifications(route.kind === 'chat' ? route.threadId : undefined);
  return null;
}
