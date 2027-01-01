import preview from '#.storybook/preview';
import { useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@ui/elements/alert-dialog';
import { Button } from '@ui/elements/button';

function Demo({ initial = false }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Delete role
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the role "Sales"?</AlertDialogTitle>
            <AlertDialogDescription>
              Its members lose the rights it gave.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => setOpen(false)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const meta = preview.meta({
  title: 'Components/Dialogs/Alert dialog',
  parameters: {
    docs: {
      description: {
        component:
          'The parts of a question that needs an answer: an `alertdialog` with no "✕" that a press outside does not close. Focus starts on the safe action, "Cancel". Use `ConfirmDialog`, which adds the waiting and the refusal, unless the question has another shape.',
      },
    },
  },
});

export const Closed = meta.story({ render: () => <Demo /> });
export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial />,
});
export const Narrow = Open.extend({
  globals: { viewport: { value: 'mobile2' } },
});
