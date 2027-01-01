import preview from '#.storybook/preview';
import { fn, screen, userEvent } from 'storybook/test';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@ui/elements/dropdown-menu';
import { ThreadNotificationsMenu } from '@ui/features/shell/notifications/thread-notifications-menu';
import { text } from '../testing/play';

const notifications = {
  defaultLevel: 'decisions_and_failures' as const,
  permission: 'granted' as const,
  onEnable: fn(),
  onChoose: fn(),
};

const meta = preview.meta({
  title: 'Blocks/Chat list/Thread notifications menu',
  component: ThreadNotificationsMenu,
  args: { level: null, notifications },
  render: (args) => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-48">
        <ThreadNotificationsMenu {...args} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async () => {
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('shell.thread.notifications'),
      }),
    );
  },
  parameters: {
    docs: {
      description: {
        component: `The notification level of one conversation, in its "⋯" menu.

- The first choice, "Default", names the user's default level. A choice saves and closes the menu; if saving fails the old mark stays and a notice says so.
- While the browser has not been asked, "Turn on in browser" asks it. Once refused, the item leads to the section "Notifications" of "My access". With permission granted there is no item.
- A conversation with notifications off carries a crossed bell in the list, read as ", notifications off".`,
      },
    },
  },
});

export const ByDefault = meta.story();

export const BrowserNotAsked = meta.story({
  args: {
    level: 'off',
    notifications: { ...notifications, permission: 'default' },
  },
});

export const BrowserBlocked = meta.story({
  args: {
    level: 'all',
    notifications: { ...notifications, permission: 'denied' },
  },
});
