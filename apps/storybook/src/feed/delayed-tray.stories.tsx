import preview from '#.storybook/preview';

import type { DelayedMessage } from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  fixtureTime,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { REPORT, turnOf } from '../testing/turns';

import { cliView, onComputer, READY } from './cli';

const delayed = (
  index: number,
  text: string,
  extra: Partial<DelayedMessage> = {},
): DelayedMessage => ({
  id: fixtureId(50 + index),
  sendAt: fixtureTime(3600 * index),
  refusal: null,
  text,
  files: [],
  tools: [],
  screen: null,
  ...extra,
});

const view = (rows: DelayedMessage[]) =>
  reads(conversationView({ entries: turnOf([]), delayed: rows }));

const TWO = [
  delayed(1, 'Collect the weekly summary'),
  delayed(2, 'Check the orders of the night', { files: [REPORT] }),
];

const meta = preview.meta({
  title: 'Blocks/Chat composer/Delayed tray',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The messages that go later, above the field: three rows, then “N more”. Each has “Send now” and “Delete”, without a confirmation; after a delete the focus goes to the next row, else the previous one, else the field.',
      },
    },
  },
  ...view(TWO),
});

export const Scheduled = meta.story();

export const Refused = meta.story({
  tags: ['!autodocs'],
  ...view([
    delayed(1, 'Collect the weekly summary', {
      refusal: 'model_unavailable',
    }),
  ]),
});

/** An interrupt of the user's own CLI left these messages unsent. */
export const Held = meta.story({
  tags: ['!autodocs'],
  decorators: [
    onComputer(READY, {
      held: [
        {
          messageId: fixtureId(61),
          text: 'Then update the changelog',
          files: [],
          createdAt: fixtureTime(1),
        },
        {
          messageId: fixtureId(62),
          text: 'And compare with the last report',
          files: [REPORT],
          createdAt: fixtureTime(2),
        },
      ],
    }),
  ],
  ...reads(cliView(turnOf([]))),
});

export const Many = meta.story({
  tags: ['!autodocs'],
  ...view(
    Array.from({ length: 5 }, (_, index) =>
      delayed(
        index + 1,
        `Report ${index + 1}: collect the incidents of the week, their causes and the follow-up tasks that are still missing`,
      ),
    ),
  ),
  play: press('[data-slot="delayed-tray"] ul + button'),
});
