import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask } from '../testing/turns';

import { cliView, onComputer } from './cli';

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI interrupt',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          '“Interrupt” of a CLI’s turn. The program takes a while to end, so the button stays with the focus, says it is stopping and is announced.',
      },
    },
  },
  ...reads(cliView([ask()], {}, { status: 'working' })),
});

export const Working = meta.story();
