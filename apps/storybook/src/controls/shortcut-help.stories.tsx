import preview from '#.storybook/preview';
import { useState } from 'react';

import { Button } from '@ui/elements/button';
import { ShortcutHelp } from '@ui/elements/shortcut-help';

function Demo({ initial = false }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Keyboard shortcuts
      </Button>
      <ShortcutHelp open={open} closeShellDialog={() => setOpen(false)} />
    </>
  );
}

const meta = preview.meta({
  title: 'Components/Menus and hints/Shortcut help',
  parameters: {
    docs: {
      description: {
        component:
          'The window of all shortcuts of the shell, in the groups "Everywhere" and "In a conversation". Its rules are on the page of the shortcut keys.',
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
