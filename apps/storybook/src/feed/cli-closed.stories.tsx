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
          'In place of the message field while the plugin of the CLI is off: the way to turn it on, and “Interrupt” while a turn runs. The line takes the focus of a button that is gone.',
      },
    },
  },
  ...reads(cliView(turnOf([]), { pluginOff: true })),
});

export const PluginOff = meta.story();
