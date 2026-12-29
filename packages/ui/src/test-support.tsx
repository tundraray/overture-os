import { useState, type ReactNode } from 'react';
import { act } from '@testing-library/react';
import {
  createTestLiveSource as createLiveSource,
  type TestLiveSource,
} from '@overture-os/client/testing';
import { createStore } from 'zustand/vanilla';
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
import { createTestIntl, createTestRender } from './testing';
import { silentLogger } from './testing/app-platform';
import { uiMessages } from './translations';

export * from '@testing-library/react';
export { server } from './testing/server';

const { TestIntlProvider, testTranslator } = createTestIntl(uiMessages);
export { TestIntlProvider, testTranslator };
export const { render, renderHook } = createTestRender(TestIntlProvider);

/** The test event source of the live store, its frames delivered in `act`: the stores they reach re-render the shell. */
export const createTestLiveSource = (): TestLiveSource =>
  createLiveSource((deliver) => act(deliver));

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
      sendTest: () => Promise.resolve('unreachable' as const),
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
