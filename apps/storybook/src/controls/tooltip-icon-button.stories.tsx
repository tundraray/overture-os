import preview from '#.storybook/preview';
import { PencilIcon, Trash2Icon } from 'lucide-react';

import { TooltipIconButton } from '@ui/elements/tooltip-icon-button';

const meta = preview.meta({
  title: 'Components/Buttons/Tooltip icon button',
  component: TooltipIconButton,
  args: { tooltip: 'Edit', children: <PencilIcon /> },
  parameters: {
    docs: {
      description: {
        component:
          'A button that shows only an icon. `tooltip` is both its accessible name and the text of the tooltip, shown on hover and on keyboard focus; under a finger no tooltip shows, so use it only where the icon reads on its own. Name the action, without a full stop.',
      },
    },
  },
});

export const Default = meta.story();

export const Top = meta.story({
  args: { tooltip: 'Delete', side: 'top', children: <Trash2Icon /> },
});

export const Disabled = meta.story({ args: { disabled: true } });

export const Focused = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});
