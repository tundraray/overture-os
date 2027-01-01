import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { ThreadHistoryList } from '@ui/features/shell/history/thread-history-list';
import { uses } from '../handlers';
import { pressButton, text } from '../testing/play';

import { placedList } from './data';
import { SidebarColumn } from './frame';

const meta = preview.meta({
  title: 'Blocks/Chat list/History group',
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
        component: `The groups the user makes in the history: "Pinned" above everything, then the sections in the user's order. The date groups follow.

- Pinned is a label only: it has no menu, is not dragged and takes no dragged conversation.
- A section's name is the user's and is not translated. It is trimmed, may not be empty and is no longer than a conversation's title; two sections may have the same name. An empty section says it has no conversations, without advice.
- The group is an \`h2\` and a list. "⋯" is named "Actions for section “{name}”" and is the Tab stop after the heading, before the first row.
- Dragging works with a mouse or a touchpad only, after 4 px of movement; Esc cancels a drag. The menus do everything dragging does: "Move to section" on a conversation, "Move up" and "Move down" on a section.
- After a move focus stays on the "⋯" of the moved section, and the move is announced ("Section “{name}” moved"). After rename or cancel focus returns to "⋯".
- A new section is a field with "New section" selected: Enter creates it, Esc or leaving the field creates nothing.
- A change the server refuses puts the group back and shows a notice.`,
      },
    },
  },
  ...uses(placedList()),
});

export const PinnedAndSections = meta.story();

export const SectionMenu = meta.story({
  tags: ['!autodocs'],
  play: pressButton(/Reports/),
});

export const Renaming = meta.story({
  tags: ['!autodocs'],
  play: async () => {
    await pressButton(/Reports/)();

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('shell.section.rename'),
      }),
    );
  },
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
