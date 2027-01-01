import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@ui/elements/dropdown-menu';
import {
  CopyThreadLinkItem,
  DeleteThreadItem,
  ExportThreadItem,
} from '@ui/elements/thread-menu-items';

const meta = preview.meta({
  title: 'Blocks/Chat list/Thread menu items',
  component: DeleteThreadItem,
  args: { onClick: fn() },
  render: ({ onClick }) => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-45">
        <ExportThreadItem onClick={onClick} />
        <CopyThreadLinkItem onClick={onClick} />
        <DeleteThreadItem onClick={onClick} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The items a conversation has both in the history and in the archive: export to a file, copy the link, delete. "Delete" is last, in the destructive colour, and asks before it acts.',
      },
    },
  },
});

export const Open = meta.story();
