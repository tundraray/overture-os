import preview from '#.storybook/preview';
import { useState } from 'react';

import { Button } from '@ui/elements/button';
import { ShortcutHelp, ShortcutKeys } from '@ui/elements/shortcut-help';

function Window() {
  const [open, setOpen] = useState(true);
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
  title: 'Components/Menus and hints/Shortcut keys',
  component: ShortcutKeys,
  args: { shortcut: 'new-chat' },
  parameters: {
    docs: {
      description: {
        component: [
          'How a shortcut is shown: a plaque per key beside a command and in the window "Keyboard shortcuts". In the tooltip of a button the shortcut stays text after the name ("New chat · Ctrl+Shift+O").',
          '**Keys.** macOS and iOS show the modifiers as signs (⌘, ⌥, ⇧), other systems as words (Ctrl, Alt, Shift). A letter is a Latin capital; a shortcut works by the position of the key, so it is the same key in any layout. Plaques are not interactive.',
          '**Text** of a row of the window is a noun or a verb without a full stop; a pair that goes both ways is two rows.',
          '**Accessibility.** The keys of a shortcut are read as one name in words ("Ctrl Shift O", on macOS "Command Shift O"). The window is a modal dialog named "Keyboard shortcuts"; each group is a table with the name of the group as its caption and hidden headings "Action" and "Shortcut". Focus starts on "✕" and returns to what opened the window, or where it was before the shortcut; Esc, "✕" and a press outside close it. A button that has a shortcut reports it in `aria-keyshortcuts`.',
        ].join('\n\n'),
      },
    },
  },
});

export const InRow = meta.story({
  render: (args) => (
    <div className="flex max-w-sm items-center justify-between gap-3 text-ui">
      New chat
      <ShortcutKeys {...args} />
    </div>
  ),
});

export const Arrows = meta.story({ args: { shortcut: 'next-thread' } });

export const InWindow = meta.story({
  tags: ['!autodocs'],
  render: () => <Window />,
});
