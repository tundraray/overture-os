import preview from '#.storybook/preview';
import { useState } from 'react';

import { Button } from '@ui/elements/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/elements/dialog';
import { Input } from '@ui/elements/input';
import { Label } from '@ui/elements/label';

type DemoProps = {
  initial?: boolean;
  size?: 'default' | 'wide';
  long?: boolean;
  closeDisabled?: boolean;
};

function Demo({ initial = false, size, long, closeDisabled }: DemoProps) {
  const [open, setOpen] = useState(initial);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        New role
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          size={size}
          closeDisabled={closeDisabled}
          className="max-h-[80dvh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>New role</DialogTitle>
            <DialogDescription>
              A role gathers rights to models and servers.
            </DialogDescription>
          </DialogHeader>
          {Array.from({ length: long ? 12 : 1 }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <Label htmlFor={`role-${index}`}>Name</Label>
              <Input id={`role-${index}`} />
            </div>
          ))}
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

const meta = preview.meta({
  title: 'Components/Dialogs/Dialog',
  parameters: {
    docs: {
      description: {
        component:
          'A modal window for a short task that needs the whole attention. It is named by its title, traps focus, and puts it on the first field or button; Esc, "✕" and a press outside close it and focus returns to what opened it. A question before an action that cannot be undone is a confirmation dialog. Below 768 px it is a bottom sheet with the main button on top.',
      },
    },
  },
});

export const Closed = meta.story({ render: () => <Demo /> });
export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial />,
});
export const Wide = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial size="wide" />,
});
export const LongContent = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial long />,
});
export const CloseUnavailable = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial closeDisabled />,
});
export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo initial />,
});
