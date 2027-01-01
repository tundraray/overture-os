import preview from '#.storybook/preview';
import { useState } from 'react';

import { Button } from '@ui/elements/button';
import { FormSheet } from '@ui/question-form';

function Demo({ place }: { place: { number: number; total: number } | null }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Fill in</Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Data for the ticket"
        titlePlace={place}
        pinned={null}
        initialFocus={() => null}
        finalFocus={() => null}
        onKeyDown={() => undefined}
        actions={
          <>
            <Button size="sm" variant="ghost" className="ms-auto">
              Skip
            </Button>
            <Button size="sm">Answer</Button>
          </>
        }
      >
        {Array.from({ length: 30 }, (_, index) => (
          <p key={index}>Field {index + 1} of the form.</p>
        ))}
      </FormSheet>
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Form sheet',
  component: FormSheet,
  parameters: {
    docs: {
      description: {
        component:
          'A form on a narrow screen: a bottom sheet with the title of the card, a body that scrolls and the row of actions pinned over the on-screen keyboard. It is a `dialog` named by the title and closes on Esc; closing keeps what was typed.',
      },
    },
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo place={null} />,
});

export const NarrowWithStepCounter = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo place={{ number: 2, total: 4 }} />,
});
