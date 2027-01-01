import preview from '#.storybook/preview';
import { PencilIcon, Trash2Icon } from 'lucide-react';

import { Button } from '@ui/elements/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@ui/elements/dropdown-menu';

function Demo({ open }: { open?: boolean }) {
  return (
    <div className="flex min-h-96 items-start justify-center pt-4">
      <DropdownMenu defaultOpen={open}>
        <DropdownMenuTrigger render={<Button variant="outline" />}>
          Actions
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Conversation</DropdownMenuLabel>
            <DropdownMenuItem>
              <PencilIcon />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem disabled>Export</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to section</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Work</DropdownMenuItem>
              <DropdownMenuItem>Later</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem defaultChecked>
            Show reasoning
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup defaultValue="all">
            <DropdownMenuRadioItem value="all">
              All notifications
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive">
            <Trash2Icon />
            Delete a conversation with a very long name that wraps in the sheet
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Menus and hints/Dropdown menu',
  parameters: {
    docs: {
      description: {
        component:
          'Actions of one thing behind a button. Enter, Space or an arrow opens it on the first item, arrows move, typing jumps, → opens a submenu and ← leaves it, Enter runs, Esc closes and returns focus to the button. The menu is named by its button. A setting switched in the menu keeps it open. An action that destroys stands last. Below 768 px it is a bottom sheet.',
      },
    },
  },
});

export const Closed = meta.story({ render: () => <Demo /> });

export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo open />,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo open />,
});
