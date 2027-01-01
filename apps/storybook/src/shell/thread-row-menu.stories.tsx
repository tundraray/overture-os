import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { ThreadHistoryList } from '@ui/features/shell/history/thread-history-list';
import { uses } from '../handlers';
import { pressButton, text } from '../testing/play';

import { placedList } from './data';
import { SidebarColumn } from './frame';

const openMenu = pressButton(/Draft of the weekly report/);

const meta = preview.meta({
  title: 'Blocks/Chat list/Thread row menu',
  render: () => <ThreadHistoryList />,
  decorators: [
    (Story) => (
      <SidebarColumn>
        <Story />
      </SidebarColumn>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The "⋯" of a conversation in the history, shown under the pointer, on focus, on the open conversation and always under a finger.

- "Open beside" is not offered for the conversation already open. "Update title" goes once the user has renamed the conversation.
- The button is named "Actions for chat “{title}”". Esc closes the menu with focus back on it; an item that moves focus somewhere else (rename, fork, open beside, archive) takes it there.
- "Delete" always asks first. "Archive" acts at once and the notice offers "Restore".`,
      },
    },
  },
  ...uses(placedList()),
});

export const Open = meta.story({ play: openMenu });

export const MoveToSection = meta.story({
  tags: ['!autodocs'],
  play: async () => {
    await openMenu();

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('shell.thread.moveToSection'),
      }),
    );
  },
});
