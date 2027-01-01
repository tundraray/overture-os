import preview from '#.storybook/preview';

import type { HistoryEntry } from '@overture-os/contracts';
import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { MODEL, reads } from '../handlers';
import { ask, chatOf } from '../testing/turns';

const failedTurn = (seq: number, reason: string): HistoryEntry[] => [
  ask(seq, `A message the reply to which ended with “${reason}”`),
  historyEntry({
    kind: 'event',
    seq: seq + 1,
    content: { event: 'failed', reason, model: MODEL },
  }),
];

const failed = (reasons: string[], retryable = true) =>
  reads(
    conversationView({
      chat: chatOf({ status: 'failed', retryable }),
      entries: reasons.flatMap((reason, index) =>
        failedTurn(index * 2 + 1, reason),
      ),
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Chat notices/Reply error in the feed',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A reply that failed: the reason in plain words at the end of the turn, never the text of the server. “Try again” stands only under the last one, while the conversation can retry.',
      },
    },
  },
  ...failed(['model_error']),
});

export const Retryable = meta.story();

export const Reasons = meta.story({
  tags: ['!autodocs'],
  ...failed(
    [
      'model_refused',
      'empty_answer',
      'answer_limit',
      'model_not_allowed',
      'model_disabled',
      'turn_limit',
    ],
    false,
  ),
});
