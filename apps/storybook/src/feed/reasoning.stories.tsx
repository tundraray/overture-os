import preview from '#.storybook/preview';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { ask, chatOf, say } from '../testing/turns';

const THOUGHT = `The error is a timeout, so the slow side is either the checkout or the gateway.

**Comparing the two logs** shows that the gateway answered every request, only later than 30 seconds.`;

const DONE = conversationView({
  entries: [ask(), say(2, 'The gateway answered too late.', [], THOUGHT)],
});

const meta = preview.meta({
  title: 'Blocks/Agent steps/Reasoning',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The reasoning of the model, one step of the work of a turn. Its row is a button: Enter and Space open it, and it stays closed after a reload. While it is the only step and no answer text follows, its text is shown open. While the model reasons the label shimmers and counts seconds; reasoning read from history has no duration.',
      },
    },
  },
  ...reads(DONE),
});

export const Closed = meta.story();

export const Open = meta.story({
  tags: ['!autodocs'],
  play: press('[data-slot="reasoning-trigger"]'),
});

export const StillReasoning = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: [ask(), say(2, '', [], THOUGHT)],
    }),
  ),
});
