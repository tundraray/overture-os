import preview from '#.storybook/preview';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { turnOf } from '../testing/turns';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Plan toggle',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Plan mode of the next message: a toggle (`aria-pressed`) with its name shown while it is on; the field’s placeholder changes with it.',
      },
    },
  },
  ...reads(conversationView({ entries: turnOf([]) })),
});

export const Off = meta.story();

export const On = meta.story({
  tags: ['!autodocs'],
  play: press('button[aria-pressed]:has(.lucide-list-checks)'),
});
