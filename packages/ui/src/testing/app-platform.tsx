import type { ReactNode } from 'react';
import {
  AppPlatformContext,
  type AppLinkProps,
  type AppLogger,
  type AppPlatform,
} from '../app-platform';
import { openBrowserAddress } from '../address-confirm';

/** A link that navigates nowhere: a plain click only asks `onNavigate`. */
const TestLink = ({ href, onNavigate, onClick, ...props }: AppLinkProps) => (
  <a
    {...props}
    href={href}
    onClick={(event) => {
      onClick?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      onNavigate?.({ preventDefault: () => undefined });
    }}
  />
);

const unexpected = (name: string) => (): never => {
  throw new Error(`The test uses ${name} of the app platform: give it one.`);
};

/** One object for all renders, as an app gives it: hooks compare it. */
export const silentLogger: AppLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** The app around a component rendered without the shell: the page `/`, where navigation does nothing. */
const testAppPlatform = (
  overrides: Partial<AppPlatform> = {},
): AppPlatform => ({
  usePath: () => '/',
  useSearch: () => new URLSearchParams(),
  address: () => '/',
  replaceAddress: () => undefined,
  navigate: () => undefined,
  opensHere: () => true,
  Link: TestLink,
  SectionScreen: () => null,
  useScreenTitle: () => undefined,
  applyLanguage: unexpected('applyLanguage'),
  applyTheme: unexpected('applyTheme'),
  openExternal: openBrowserAddress,
  onSessionEnd: unexpected('onSessionEnd'),
  signOut: unexpected('signOut'),
  isInView: () => true,
  notifications: {
    permission: () => 'default',
    show: unexpected('notifications.show'),
    close: () => undefined,
    onClick: () => () => undefined,
  },
  canEnableNotifications: true,
  focusWindow: () => undefined,
  AttentionMark: () => null,
  McpReturnScope: ({ children }) => children,
  useMcpSignIn: () => ({ href: '/sign-in', failed: false }),
  uploadFile: unexpected('uploadFile'),
  get document() {
    return unexpected('document')();
  },
  logger: silentLogger,
  ...overrides,
});

export const TestAppPlatform = ({
  overrides,
  children,
}: {
  overrides?: Partial<AppPlatform>;
  children: ReactNode;
}) => (
  <AppPlatformContext value={testAppPlatform(overrides)}>
    {children}
  </AppPlatformContext>
);
