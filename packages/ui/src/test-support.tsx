import { useState, type ReactElement, type ReactNode } from 'react';
import { createStore } from 'zustand/vanilla';

import { WaitingFrameContext } from './elements/card-parts';
import {
  createShellServices,
  type CreateShellServicesOptions,
} from './features/shell/create-shell-services';
import type {
  NotificationsState,
  NotificationsStore,
} from './lib/shell/notifications';
import {
  ShellServicesContext,
  type ShellServices,
} from './lib/shell/shell-services';
import type { ShellSections } from './lib/shell/shell-slots';
import {
  createTestIntl,
  createTestLiveSource,
  createTestRender,
} from './testing';
import { silentLogger } from './testing/app-platform';
import { uiMessages } from './translations';

export * from '@testing-library/react';
export { createTestLiveSource };
export { server } from './testing/server';

const { TestIntlProvider, testTranslator } = createTestIntl(uiMessages);
export { TestIntlProvider, testTranslator };
export const { render, renderHook } = createTestRender(TestIntlProvider);

/** Notifications of a browser that shows none, as of a page without https. */
const testNotifications = (): NotificationsStore =>
  Object.assign(
    createStore<NotificationsState>()(() => ({
      permission: 'insecure',
      pushSupported: false,
      device: 'idle',
      offerDismissed: false,
      messageAccepted: false,
    })),
    {
      refresh: () => Promise.resolve(),
      connect: () => Promise.resolve(),
      endpoint: () => Promise.resolve(null),
      ask: () => Promise.resolve('insecure' as const),
      dismissOffer: () => undefined,
      noteMessageAccepted: () => undefined,
    },
  );

/** An app without the admin panel. */
const NO_SECTIONS: ShellSections = { AdminSidebarNav: () => null };

/** The shell's real services in an app without sections. */
export const createTestShellServices = (
  options: Pick<CreateShellServicesOptions, 'openEventSource'> = {},
): ShellServices =>
  createShellServices({
    ...options,
    logger: silentLogger,
    notifications: testNotifications(),
    sections: NO_SECTIONS,
  });

/** The shell's services for a component rendered without the shell, one set per mount. */
export function ShellServicesProvider({ children }: { children: ReactNode }) {
  const [services] = useState(() => createTestShellServices());
  return (
    <ShellServicesContext.Provider value={services}>
      {children}
    </ShellServicesContext.Provider>
  );
}

/** A card as the open card of the waiting stack shows it. */
export const inStack = (card: ReactElement) => (
  <WaitingFrameContext.Provider
    value={{
      head: null,
      matter: null,
      expanded: true,
      bodyId: 'body',
      fold: () => undefined,
    }}
  >
    {card}
  </WaitingFrameContext.Provider>
);
