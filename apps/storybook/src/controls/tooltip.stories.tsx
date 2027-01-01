import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui/elements/tooltip';

const meta = preview.meta({
  title: 'Components/Menus and hints/Tooltip',
  component: TooltipContent,
  args: { children: 'New chat · Ctrl+Shift+O' },
  parameters: {
    docs: {
      description: {
        component:
          'A short line about a control, on hover and on keyboard focus; Esc hides it. It is never the only place of a name or of information: under a coarse pointer no tooltip shows. A shortcut follows the name as text.',
      },
    },
  },
  render: (args) => (
    <div className="p-12">
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline" />}>
          New chat
        </TooltipTrigger>
        <TooltipContent {...args} />
      </Tooltip>
    </div>
  ),
});

export const Closed = meta.story();

export const Focused = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});

export const LongText = meta.story({
  tags: ['!autodocs'],
  args: {
    side: 'bottom',
    children:
      'The conversation is too long to be forked from this message, so the button does nothing here.',
  },
  play: async ({ userEvent }) => {
    await userEvent.tab();
  },
});
