import preview from '#.storybook/preview';
import { useRef, useState } from 'react';

import { Button } from '@ui/elements/button';
import { ConfirmDialog } from '@ui/elements/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/elements/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@ui/elements/dropdown-menu';
import { Input } from '@ui/elements/input';
import { Popover, PopoverContent } from '@ui/elements/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/elements/select';

function MenuSheet() {
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        Actions
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuItem>
          Send this conversation to the people of the whole support department
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const PERIODS = ['Every day', 'Every week', 'Every month'];

function ListSheet() {
  return (
    <Select defaultOpen defaultValue="Every week">
      <SelectTrigger aria-label="Repeat">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PERIODS.map((period) => (
          <SelectItem key={period} value={period}>
            {period}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PopoverSheet() {
  const [open, setOpen] = useState(true);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={button} variant="outline" onClick={() => setOpen(true)}>
        Filters
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent anchor={button} finalFocus={button}>
          <p className="font-medium">Filters</p>
          <Input aria-label="Author" placeholder="Author" />
        </PopoverContent>
      </Popover>
    </>
  );
}

function DialogSheet() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        New role
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New role</DialogTitle>
          </DialogHeader>
          <Input aria-label="Name" placeholder="Name" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setOpen(false)}>Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ConfirmationSheet() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Delete role
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={'Delete the role "Sales"?'}
        body="Its members lose the rights it gave."
        confirmLabel="Delete"
        onConfirm={() => Promise.resolve()}
        renderError={() => null}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Components/Dialogs/Bottom sheet',
  globals: { viewport: { value: 'mobile2' } },
  parameters: {
    docs: {
      description: {
        component: [
          'Below 768 px a menu, a popover, a list of choices and a dialog come from the bottom edge at full width, so a finger need not reach for a small layer at the edge and nothing is cut by a narrow window. No screen asks for it: the parts of the kit do it by themselves, with the same texts as on a wide screen.',
          '**Closing.** Choosing an item, Esc, a press on the dimmed page or the cancel of a dialog. There is no drag gesture: the handle is decoration and is hidden from a screen reader.',
          '**Focus** goes to the first item of a menu or the first field of a dialog, in a confirmation to the safe action, and returns to what opened the sheet. Focus is trapped, Tab goes round inside, and the page under the sheet does not scroll.',
          '**Accessibility.** The role is that of the overlay (`menu`, `listbox`, `dialog`, `alertdialog`), modal. The name is the title of the sheet; a menu is named by its button. A long menu item wraps instead of being cut.',
        ].join('\n\n'),
      },
    },
  },
});

export const Menu = meta.story({ render: () => <MenuSheet /> });
export const ListOfChoices = meta.story({
  tags: ['!autodocs'],
  render: () => <ListSheet />,
});
export const PopoverContents = meta.story({
  tags: ['!autodocs'],
  render: () => <PopoverSheet />,
});
export const DialogContents = meta.story({
  tags: ['!autodocs'],
  render: () => <DialogSheet />,
});
export const Confirmation = meta.story({
  tags: ['!autodocs'],
  render: () => <ConfirmationSheet />,
});
