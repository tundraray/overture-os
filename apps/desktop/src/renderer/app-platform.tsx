import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { pathOf, uploadFile } from '@overture-os/client';
import {
  AnswerLinkContext,
  AppPlatformContext,
  leaveThenGo,
  SectionScreen,
  shellDocument,
  useAppPlatform,
  type AppLinkProps,
  type AppPlatform,
  type ShellServices,
} from '@overture-os/ui';
import { UPLOAD_ID_HEADER } from '../shared/desktop';
import { logger } from './logger';
import {
  McpConnectionsContext,
  useDesktopMcpSignIn,
  useMcpConnections,
} from './mcp-connect';
import { windowsNotifications } from './notifications';
import { activeAddress, opensInTab, type WindowTabs } from './window-tabs';
import type { UserChange } from './workspace';

/** The page sees a file go only to the main process, which tells the share that has left the computer. */
const sendFile: AppPlatform['uploadFile'] = async ({
  file,
  signal,
  onProgress,
}) => {
  const id = crypto.randomUUID();
  const stop = window.desktop.onUploadProgress((uploadId, percent) => {
    if (uploadId === id) onProgress(percent);
  });
  try {
    return await uploadFile({
      file,
      signal,
      onProgress: () => {},
      headers: { [UPLOAD_ID_HEADER]: id },
    });
  } finally {
    stop();
  }
};

/** A click with Ctrl or the wheel does what a plain one does. */
function DesktopLink({
  href,
  onNavigate,
  onClick,
  onAuxClick,
  ...props
}: AppLinkProps) {
  const { navigate } = useAppPlatform();
  const follow = () => {
    let stopped = false;
    onNavigate?.({ preventDefault: () => (stopped = true) });
    if (!stopped) navigate(href);
  };
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        follow();
      }}
      onAuxClick={(event) => {
        onAuxClick?.(event);
        if (event.defaultPrevented || event.button !== 1) return;
        event.preventDefault();
        follow();
      }}
    />
  );
}

/** The dot on the taskbar icon. */
function TaskbarMark({ count }: { count: number }) {
  const label = useTranslations('shell.thread.state')('waiting_for_you');
  useEffect(() => {
    window.desktop
      .setAttention({ count, label })
      .catch((error: unknown) =>
        logger.error('attention dot not changed', { error }),
      );
  }, [count, label]);
  return null;
}

/** The query of the tab on view. */
function useTabSearch(tabs: WindowTabs): URLSearchParams {
  const search = useStore(
    tabs,
    (state) => new URL(activeAddress(state), location.origin).search,
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

/** The screen's name goes on the tab of its path. */
function useTabName(tabs: WindowTabs, name: string | undefined): void {
  const path = useStore(tabs, (state) => pathOf(activeAddress(state)));
  useEffect(() => {
    if (name !== undefined) tabs.rename(path, name);
  }, [tabs, path, name]);
}

/** What needs neither the tabs nor the shell's services. */
const DESKTOP_WINDOW = {
  opensHere: opensInTab,
  Link: DesktopLink,
  SectionScreen,
  // The main process sees the refused answer first and tells the window that the session has ended.
  onSessionEnd: (code) => logger.info('session ended', { code }),
  signOut: () => window.desktop.signOut(),
  // A covered window may stay `visible` to the page, so focus decides.
  isInView: () => document.hasFocus(),
  notifications: windowsNotifications,
  canEnableNotifications: false,
  focusWindow: () => {
    window.desktop
      .focusWindow()
      .catch((error: unknown) =>
        logger.error('window not brought forward', { error }),
      );
  },
  AttentionMark: TaskbarMark,
  McpReturnScope: ({ children }) => children,
  useMcpSignIn: useDesktopMcpSignIn,
  uploadFile: sendFile,
  visualizationFrame: './visualization-frame.html',
  projectsOnComputer: {
    read: (projectId) => window.desktop.readProject(projectId),
    chooseFolder: (projectId) => window.desktop.chooseProjectFolder(projectId),
    chooseFile: (projectId) => window.desktop.chooseProjectFile(projectId),
    saveSidebar: (projectId, change) =>
      window.desktop.saveProjectSidebar(projectId, change),
  },
  cliOnComputer: {
    state: (executor) => window.desktop.cliState(executor),
    check: (executor) => window.desktop.checkCli(executor),
    chooseFolder: () => window.desktop.chooseFolder(),
    preparePlace: (placeId, source, files) =>
      window.desktop.preparePlace(placeId, source, files),
    placeOf: (placeId) => window.desktop.placeOf(placeId),
  },
  logger,
} satisfies Partial<AppPlatform>;

/** Gives the shared shell the Desktop window: its tabs hold the screens it has, the browser opens every other page. */
export function DesktopAppPlatform({
  tabs,
  services,
  changeUser,
  children,
}: {
  tabs: WindowTabs;
  services: ShellServices;
  /** The window draws its language and theme by the employee it holds. */
  changeUser: (change: UserChange) => void;
  children: ReactNode;
}) {
  const t = useTranslations('chat');
  const address = useStore(tabs, activeAddress);

  const { base, openPath, openLink } = useMemo(() => {
    const navigate: AppPlatform['navigate'] = (target, options) => {
      if (!opensInTab(target))
        window.desktop
          .openInBrowser(target)
          .catch((error: unknown) =>
            logger.error('page not opened', { path: pathOf(target), error }),
          );
      else if (options?.replace) tabs.move(tabs.getState().active, target);
      else tabs.open(target);
    };
    const openPath = (path: string) =>
      leaveThenGo(services.leaveGuard, () => navigate(path));
    const openLink = async (href: string) => {
      const url = new URL(href, location.origin);
      const path = url.pathname + url.search + url.hash;
      if (url.origin === location.origin && opensInTab(path)) openPath(path);
      else await window.desktop.openInBrowser(url.href);
    };
    return {
      base: {
        ...DESKTOP_WINDOW,
        usePath: () => useStore(tabs, (state) => pathOf(activeAddress(state))),
        useSearch: () => useTabSearch(tabs),
        useScreenTitle: (name) => useTabName(tabs, name),
        replaceAddress: (target) => tabs.move(tabs.getState().active, target),
        navigate,
        applyLanguage: (language) => changeUser({ language }),
        applyTheme: (theme) => changeUser({ theme }),
        openExternal: ({ href }) => openLink(href),
        document: shellDocument(services, logger),
      } satisfies Partial<AppPlatform>,
      openPath,
      openLink,
    };
  }, [tabs, services, changeUser]);

  const readAddress = useCallback(() => address, [address]);
  const platform = useMemo<AppPlatform>(
    () => ({ ...base, address: readAddress }),
    [base, readAddress],
  );
  const connections = useMcpConnections({
    tabs,
    store: services.mcpConnections,
    openPath,
  });

  return (
    <AppPlatformContext value={platform}>
      <AnswerLinkContext
        value={(href) =>
          openLink(href).catch(() => {
            toast.error(t('linkOpenFailed'));
          })
        }
      >
        <McpConnectionsContext value={connections}>
          {children}
        </McpConnectionsContext>
      </AnswerLinkContext>
    </AppPlatformContext>
  );
}
