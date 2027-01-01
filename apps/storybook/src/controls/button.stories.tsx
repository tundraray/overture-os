import preview from '#.storybook/preview';
import { PlusIcon } from 'lucide-react';

import { Button } from '@ui/elements/button';

const meta = preview.meta({
  title: 'Components/Buttons/Button',
  component: Button,
  args: { children: 'Save' },
  parameters: {
    docs: {
      description: {
        component:
          'An action on press; going to another place is a link. One primary button to a form or a window, `outline` or `ghost` for the rest, `destructive` for an action that destroys. The text names the action ("Delete", not "OK"). A button that shows only an icon has an accessible name, or is a `TooltipIconButton`. Enter and Space press it. A button that opens something says so with `aria-expanded`, a toggle with `aria-pressed`.',
      },
    },
  },
});

export const Primary = meta.story();
export const Outline = meta.story({ args: { variant: 'outline' } });
export const Secondary = meta.story({ args: { variant: 'secondary' } });
export const Ghost = meta.story({ args: { variant: 'ghost' } });

export const Destructive = meta.story({
  args: { variant: 'destructive', children: 'Delete' },
});

export const Link = meta.story({ args: { variant: 'link' } });
export const Small = meta.story({ args: { size: 'sm' } });

export const Icon = meta.story({
  args: { size: 'icon', 'aria-label': 'Add', children: <PlusIcon /> },
});

export const SmallIcon = meta.story({
  args: { size: 'icon-sm', 'aria-label': 'Add', children: <PlusIcon /> },
});

export const WithIcon = meta.story({
  args: {
    children: (
      <>
        <PlusIcon />
        Add
      </>
    ),
  },
});

export const Disabled = meta.story({ args: { disabled: true } });

export const Pressed = meta.story({
  args: { variant: 'ghost', 'aria-pressed': true },
});

export const Expanded = meta.story({
  args: { variant: 'outline', 'aria-expanded': true },
});

export const Invalid = meta.story({
  args: { variant: 'outline', 'aria-invalid': true },
});
