import { render, waitFor } from '@testing-library/react';
import { IntlProvider } from 'use-intl';
import { afterEach, expect, it, vi } from 'vitest';

import { ThreadSummarySchema } from '@overture-os/contracts';
import { currentUser } from '@overture-os/contracts/testing';
import { createShellServices, formats, uiMessages } from '@overture-os/ui';
import {
  useAttentionNotifications,
  type AttentionNotificationsInput,
} from '@overture-os/ui/testing';

import { DesktopAppPlatform } from './app-platform';
import { logger } from './logger';
import { createNotificationsStore } from './notifications';
import { DESKTOP_SECTIONS } from './sections';
import { createWindowTabs } from './window-tabs';

const NOW = '2026-10-28T10:00:00.000Z';

const thread = ThreadSummarySchema.parse({
  id: 't1',
  title: 'Budget',
  createdAt: NOW,
  updatedAt: NOW,
  forkable: true,
  forkedFrom: null,
  forkCount: 0,
  notificationLevel: null,
  pinned: false,
  sectionId: null,
  archivedAt: null,
  executor: null,
});

afterEach(() => {
  Reflect.deleteProperty(window, 'desktop');
  vi.restoreAllMocks();
});

const shownBudget = [{ key: 't1', title: 'Budget', body: 'Reply ready' }];

// Catches: a notification about the conversation the person is reading, or silence while the open conversation's
// window is minimised or covered: the page still calls itself visible then.
it.each([
  { place: 'open in the focused window', open: true, focused: true, shown: [] },
  {
    place: 'open in a window without focus',
    open: true,
    focused: false,
    shown: shownBudget,
  },
  {
    place: 'not open in the focused window',
    open: false,
    focused: true,
    shown: shownBudget,
  },
])(
  'an answer in a conversation $place shows $shown.length notifications',
  async ({ open, focused, shown }) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused);
    const notifications: unknown[] = [];

    Object.assign(window, {
      desktop: {
        showNotification: async (notification: unknown) => {
          notifications.push(notification);
        },
        closeNotification: async () => {},
        onNotificationClick: () => () => {},
      },
    });

    const decided: string[] = [];

    let attention: Parameters<
      AttentionNotificationsInput['live']['onAttention']
    >[0] = () => {};

    const input: AttentionNotificationsInput = {
      live: {
        onAttention: (listener) => {
          attention = listener;
          return () => {};
        },
        onNotice: () => () => {},
      },
      openThreadId: open ? 't1' : 't2',
      user: currentUser(),
      getThread: async () => thread,
      openPath: () => {},
      logger: { info: (text) => decided.push(text), error: vi.fn() },
    };

    function Shell() {
      useAttentionNotifications(input);
      return null;
    }

    const services = createShellServices({
      logger,
      notifications: createNotificationsStore(),
      sections: DESKTOP_SECTIONS,
    });

    render(
      <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
        <DesktopAppPlatform
          tabs={createWindowTabs()}
          services={services}
          changeUser={() => undefined}
          waitsForServer={false}
        >
          <Shell />
        </DesktopAppPlatform>
      </IntlProvider>,
    );

    attention({ threadId: 't1', event: 'answer' });

    await waitFor(() => expect(decided).toHaveLength(1));
    expect(notifications).toEqual(shown);
  },
);
