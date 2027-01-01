import preview from '#.storybook/preview';

import { AppSidebar } from '@ui/features/shell/app-sidebar';
import { InShell } from '../environments';
import { uses } from '../handlers';

import { list, placedList } from './data';

const meta = preview.meta({
  title: 'Blocks/App shell/App sidebar',
  component: AppSidebar,
  decorators: [
    (Story) => (
      <InShell>
        <div className="flex h-dvh">
          <Story />
        </div>
      </InShell>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The column of the current section beside the rail: "New chat" with the import button, "Projects", "Archive", the search and the history. On the admin panel's addresses it holds the panel's sections instead, shown in the admin area's stories.

- Below 768 px it is a drawer; a choice in it closes the drawer.
- Its edge can be dragged to change the width; the width is remembered.`,
      },
    },
  },
  ...uses(list()),
});

export const Chats = meta.story();

export const PinnedAndSections = meta.story({
  tags: ['!autodocs'],
  ...uses(placedList()),
});
