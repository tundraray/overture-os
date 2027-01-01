import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { turnOf } from '../testing/turns';

import { cliView } from './cli';

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI closed',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'In place of the message field when this client cannot write to the CLI: why, and “Interrupt” while a turn runs. The line takes the focus of a button that is gone.',
      },
    },
  },
  ...reads(cliView(turnOf([]), { closed: 'desktop_required' })),
});

export const DesktopRequired = meta.story();

export const PluginOff = meta.story({
  tags: ['!autodocs'],
  ...reads(cliView(turnOf([]), { closed: 'plugin_off' })),
});
