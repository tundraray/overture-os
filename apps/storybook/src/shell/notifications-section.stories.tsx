import preview from '#.storybook/preview';

import { NotificationsSection } from '@ui/features/account/notifications-section';

import { inSection } from './section-frame';

const meta = preview.meta({
  title: 'Blocks/Account/Notifications section',
  component: NotificationsSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component: `What the user is told about and on this device: the default level, the state of the browser's permission and a test notification.

- The level is a radio group; a choice saves at once. A conversation can have its own level in its menu.
- What this device can show is said in one line; a change of it is announced only after the user's own action.
- The permission is asked only by a button. Its result moves focus to the test button or to the level.`,
      },
    },
  },
});

export const Filled = meta.story();
