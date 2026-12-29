import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { pathOf, uploadFile } from '@overture-os/client';
import {
  AnswerLinkContext,
  AppPlatformContext,
  leaveThenGo,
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

/** What needs neither the tabs nor the shell's services. */
const DESKTOP_WINDOW = {
  opensHere: opensInTab,
  Link: DesktopLink,
  SectionScreen: () => null,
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
  logger,
} satisfies Partial<AppPlatform>;

/** Gives the shared shell the Desktop window: its tabs hold the screens it has, the browser opens every other page. */
export function DesktopAppPlatform({
  tabs,
  services,
  children,
}: {
  tabs: WindowTabs;
  services: ShellServices;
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
        replaceAddress: (target) => tabs.move(tabs.getState().active, target),
        navigate,
        openExternal: ({ href }) => openLink(href),
        document: shellDocument(services, { navigate, logger }),
      } satisfies Partial<AppPlatform>,
      openPath,
      openLink,
    };
  }, [tabs, services]);

  const readAddress = useCallback(() => address, [address]);
  const platform = useMemo<AppPlatform>(
    () => ({ ...base, address: readAddress }),
    [base, readAddress],
  );
  const connections = useMcpConnections(tabs, openPath);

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
