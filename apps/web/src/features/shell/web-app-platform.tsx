'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { SignOutBody } from '@overture-os/contracts';
import { uploadFile } from '@overture-os/client';
import {
  AppPlatformContext,
  openBrowserAddress,
  shellDocument,
  type AppPlatform,
  type ShellServices,
  type NotificationsStore,
} from '@overture-os/ui';
import { authApi } from '@/features/auth/auth-api';
import { loginPath } from '@/features/auth/login-reason';
import { redirectToLogin } from '@/features/auth/session-redirect';
import { LocaleSync } from '@/i18n/locale-sync';
import { logger } from '@/lib/logger';
import { chooseTheme } from '@/lib/theme';
import { createTabNotifications } from './notifications/tab-notifications';
import { WebSectionScreen } from './section-screens';
import { takeSpareEntry } from './use-leave-guard-history';
import {
  useDesktopConnectReturn,
  useWebMcpSignIn,
  WebMcpReturnScope,
} from './web-mcp-connect';

/**
 * The sign-out body with this browser's push endpoint, so the server deletes its subscription (attention-push KD-7);
 * none without a subscription. Signing out matters more than the subscription: a browser error goes to the log and
 * the sign-out goes on without a body.
 */
async function signOutBody(
  notifications: NotificationsStore,
): Promise<SignOutBody | undefined> {
  try {
    const pushEndpoint = await notifications.endpoint();
    return pushEndpoint === null ? undefined : { pushEndpoint };
  } catch (error) {
    logger.error('sign-out: reading the push endpoint failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return undefined;
  }
}

/** The tab icon with the attention dot (app-icon.md, state "Waiting for you"). */
const ATTENTION_ICON = '/icon-attention.svg';

/** While decisions wait, a second tab icon link, which React lifts into `<head>` after the app's own icon. */
const TabIconMark = ({ count }: { count: number }) =>
  count > 0 ? (
    <link rel="icon" href={ATTENTION_ICON} type="image/svg+xml" />
  ) : null;

/** What needs neither the router nor the shell's services. */
const BROWSER_TAB = {
  usePath: usePathname,
  useSearch: useSearchParams,
  address: () => {
    const { pathname, search, hash } = window.location;
    return `${pathname}${search}${hash}`;
  },
  // `null`, not the current state: Next's router takes an outside replace into its own address only without its marker.
  replaceAddress: (address) => window.history.replaceState(null, '', address),
  opensHere: () => true,
  Link,
  SectionScreen: WebSectionScreen,
  // The page's title, which the shared code writes, names the browser tab.
  useScreenTitle: () => {},
  applyTheme: chooseTheme,
  openExternal: openBrowserAddress,
  onSessionEnd: (code) => redirectToLogin(code),
  isInView: () => document.visibilityState === 'visible',
  canEnableNotifications: true,
  focusWindow: () => window.focus(),
  AttentionMark: TabIconMark,
  McpReturnScope: WebMcpReturnScope,
  useMcpSignIn: useWebMcpSignIn,
  uploadFile,
  logger,
} satisfies Partial<AppPlatform>;

/** Gives the shared shell the browser tab and the Next router. */
export function WebAppPlatform({
  services,
  children,
}: {
  services: ShellServices;
  children: ReactNode;
}) {
  const router = useRouter();
  useDesktopConnectReturn(services.mcpConnections);
  const [notifications] = useState(createTabNotifications);
  const platform = useMemo<AppPlatform>(() => {
    const navigate: AppPlatform['navigate'] = (address, options) =>
      takeSpareEntry() || options?.replace
        ? router.replace(address)
        : router.push(address);
    return {
      ...BROWSER_TAB,
      navigate,
      // The server draws the texts, in the language its cookie now names.
      applyLanguage: () => router.refresh(),
      notifications,
      // The login page loads in full, so no store of this session survives.
      signOut: async () => {
        await authApi.signOut(await signOutBody(services.notifications));
        services.navigate(loginPath({ reason: 'signed_out' }));
      },
      document: shellDocument(services, logger),
    };
  }, [notifications, router, services]);
  return (
    <AppPlatformContext value={platform}>
      <LocaleSync currentUser={services.currentUser} />
      {children}
    </AppPlatformContext>
  );
}
