import preview from '#.storybook/preview';
import { useRef, useState } from 'react';

import { Button } from '@ui/elements/button';
import { HoverCard, Popover, PopoverContent } from '@ui/elements/popover';

function Demo({ initial = false }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex justify-center p-12">
      <Button ref={button} variant="outline" onClick={() => setOpen(!open)}>
        Filters
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent anchor={button} finalFocus={button}>
          <p className="font-medium">Filters</p>
          <p className="text-muted-foreground">Only records shared with me.</p>
          <Button size="sm">Apply</Button>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Card() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex justify-center p-24">
      <HoverCard
        open={open}
        onOpenChange={setOpen}
        trigger={<Button variant="link" />}
        card={<p>Payments log, 42 records, read today.</p>}
      >
        Source
      </HoverCard>
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Menus and hints/Popover',
  parameters: {
    docs: {
      description: {
        component:
          'A layer of content beside the control that opened it. Esc or a press outside closes it and focus returns to the control. Below 768 px it is a modal bottom sheet with a focus trap. `HoverCard` shows on hover and focus, takes no focus by itself, stays while focus moves into it and describes its control while open.',
      },
    },
  },
});

export const Closed = meta.story({ render: () => <Demo /> });

export const Open = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo initial />,
});

export const OnFocus = meta.story({
  tags: ['!autodocs'],
  render: () => <Card />,
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});
