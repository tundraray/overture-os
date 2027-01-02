import { act, fireEvent, render, screen } from '@testing-library/react';
import { useContext, useEffect } from 'react';
import { IntlProvider } from 'use-intl';
import { afterEach, expect, it, vi } from 'vitest';

import { threadPath } from '@overture-os/contracts';
import {
  AnswerLinkContext,
  createShellServices,
  formats,
  SCREEN_EDIT,
  TooltipProvider,
  uiMessages,
  useAppPlatform,
  useOpenPath,
} from '@overture-os/ui';
import { ShellServicesContext } from '@overture-os/ui/testing';

import { DesktopAppPlatform } from './app-platform';
import { logger } from './logger';
import { createNotificationsStore } from './notifications';
import { DESKTOP_SECTIONS } from './sections';
import { TabRow } from './tab-row';
import { activeAddress, createWindowTabs } from './window-tabs';

const BUDGET = threadPath('budget');
const PLAN = threadPath('plan');

vi.mock('@overture-os/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@overture-os/ui')>()),
  useThreadTitles: () => new Map([['budget', 'Budget']]),
}));

afterEach(() => {
  Reflect.deleteProperty(window, 'desktop');
});

/** A link in an answer, and the shell's listener of clicked notifications. */
function Screen() {
  const openLink = useContext(AnswerLinkContext);
  const { notifications } = useAppPlatform();
  const openPath = useOpenPath();
  useEffect(() => notifications.onClick(openPath), [notifications, openPath]);
  return (
    <button onClick={() => void openLink?.(location.origin + PLAN)}>
      Link in the answer
    </button>
  );
}

// Catches: the edit on view is thrown away without a question, or "Leave without saving" does not do what was chosen.
it.each([
  {
    name: 'choosing another tab',
    choose: () =>
      fireEvent.click(screen.getByRole('tab', { name: 'New chat' })),
    opened: ['/', BUDGET],
    active: '/',
  },
  {
    name: 'closing its own tab',
    choose: () =>
      fireEvent.click(screen.getByRole('button', { name: /Budget/ })),
    opened: ['/'],
    active: '/',
  },
  {
    name: 'a click on a notification',
    choose: (notification: (key: string) => void) => notification(PLAN),
    opened: ['/', BUDGET, PLAN],
    active: PLAN,
  },
  {
    name: 'a link in the text',
    choose: () => fireEvent.click(screen.getByText('Link in the answer')),
    opened: ['/', BUDGET, PLAN],
    active: PLAN,
  },
])(
  '$name asks about the unsaved change first',
  async ({ choose, opened, active }) => {
    let clickNotification = (_key: string): void => {};

    Object.assign(window, {
      desktop: {
        onNotificationClick: (listener: typeof clickNotification) => {
          clickNotification = listener;
          return () => {};
        },
      },
    });

    const services = createShellServices({
      logger,
      notifications: createNotificationsStore(),
      sections: DESKTOP_SECTIONS,
    });

    const { leaveGuard } = services;
    const tabs = createWindowTabs();
    tabs.open(BUDGET);
    leaveGuard.hold(SCREEN_EDIT, { kind: 'record', name: 'Draft' });

    render(
      <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
        <TooltipProvider>
          <ShellServicesContext value={services}>
            <DesktopAppPlatform
              tabs={tabs}
              services={services}
              changeUser={() => undefined}
              waitsForServer={false}
            >
              <TabRow tabs={tabs} />
              <Screen />
            </DesktopAppPlatform>
          </ShellServicesContext>
        </TooltipProvider>
      </IntlProvider>,
    );

    const answer = (leave: boolean) =>
      act(async () => {
        choose(clickNotification);
        expect(leaveGuard.getState().question).not.toBeNull();
        leaveGuard.answer(leave);
      });

    await answer(false);
    expect(activeAddress(tabs.getState())).toBe(BUDGET);
    expect(leaveGuard.getState().held).toHaveLength(1);

    await answer(true);
    expect(activeAddress(tabs.getState())).toBe(active);
    expect(tabs.getState().tabs.map(({ address }) => address)).toEqual(opened);
  },
);
