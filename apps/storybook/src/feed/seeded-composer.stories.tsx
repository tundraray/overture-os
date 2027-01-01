import preview from '#.storybook/preview';

import {
  conversationView,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ANSWER, ask, say } from '../testing/turns';

import { fieldReads, VIEW } from './view';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Seeded composer',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The field with what was chosen for the next message: chips of library records, pills of mentions, a quote and files. Backspace in an empty field removes the last mention pill, then the open material, then the chip of an agent.',
      },
    },
  },
  ...fieldReads(VIEW, {
    chips: [
      { kind: 'agent', id: fixtureId(31), name: 'Log review' },
      { kind: 'skill', id: fixtureId(32), name: 'Weekly incident summary' },
    ],
    pills: [
      {
        ref: { kind: 'conversation', id: fixtureId(21) },
        title: 'Payment outage, 1 December',
      },
    ],
  }),
});

export const Chosen = meta.story();

/** The action of the “+” menu stands where a record's chip does; one replaces the other. */
export const ActionChosen = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, { chips: [{ action: 'test_run' }] }),
});

export const Quoted = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, {
    text: 'Which limit is it in the code?',
    quote: { text: ANSWER.replaceAll('**', ''), messageId: 'turn-2' },
  }),
});

/** A message sent with a quote reads as quoted lines over the text. */
export const SentQuote = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: [
        ask(),
        say(2),
        historyEntry({
          kind: 'user_message',
          seq: 3,
          content: {
            text: '> the checkout waits for 30\n\nWhere is this limit set?',
          },
        }),
      ],
    }),
  ),
});
