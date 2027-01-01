import preview from '#.storybook/preview';
import { fn, screen, userEvent } from 'storybook/test';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@ui/elements/dropdown-menu';
import { MoveToSectionMenu } from '@ui/elements/move-to-section-menu';
import { text } from '../testing/play';

const SECTIONS = [
  { id: 's1', name: 'Client «Daisy»' },
  { id: 's2', name: 'Reports' },
  { id: 's3', name: 'Everything about the migration of the billing system' },
];

const meta = preview.meta({
  title: 'Blocks/Chat list/Move to section menu',
  component: MoveToSectionMenu,
  args: {
    place: {
      pinned: false,
      sectionId: 's2',
      sections: SECTIONS,
      onPlace: fn(),
      onNewSection: fn(),
    },
    onNewSection: fn(),
  },
  render: (args) => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-48">
        <MoveToSectionMenu {...args} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async () => {
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('shell.thread.moveToSection'),
      }),
    );
  },
  parameters: {
    docs: {
      description: {
        component: `"Move to section" of a conversation's menu: the sections in the user's order with the current one checked, then "New section" and, for a conversation in a section, "Remove from section".

- The sections are a radio group; a choice saves and closes the menu.
- The submenu opens to the side from 640 px and above its item below it.`,
      },
    },
  },
});

export const InASection = meta.story();

export const WithoutSections = meta.story({
  args: {
    place: {
      pinned: false,
      sectionId: null,
      sections: [],
      onPlace: fn(),
      onNewSection: fn(),
    },
  },
});
