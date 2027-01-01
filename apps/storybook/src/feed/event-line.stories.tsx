import preview from '#.storybook/preview';

import type { HistoryEntry } from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { MODEL, myModels, reads } from '../handlers';
import { ask, chatOf, say } from '../testing/turns';

type EventContent = Partial<
  Extract<HistoryEntry, { kind: 'event' }>['content']
>;

const eventLine = (seq: number, content: EventContent) =>
  historyEntry({ kind: 'event', seq, content });

const after = (...events: EventContent[]) => [
  ask(),
  say(2),
  ...events.map((content, index) => eventLine(index + 3, content)),
];

const meta = preview.meta({
  title: 'Blocks/Chat notices/Event line',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A line of the feed for what happened without an answer of the model: a stop, a failure of the platform or a provider, a compaction, a fork, news of another conversation. “Continue” stands under the user’s own stop while that line ends the feed.',
      },
    },
  },
  ...reads(
    conversationView({
      chat: chatOf({ status: 'interrupted' }),
      entries: after({ event: 'interrupted' }),
    }),
  ),
});

export const Interrupted = meta.story();

export const Lines = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: [
        ...after(
          { event: 'stopped' },
          { event: 'stopped_with_parent' },
          { event: 'continued' },
          { event: 'compacted' },
          { event: 'compaction_failed' },
        ),
        historyEntry({
          kind: 'notice',
          seq: 20,
          content: {
            text: 'A notice for the model',
            missingReport: 'Log review',
          },
        }),
        historyEntry({
          kind: 'notice',
          seq: 21,
          content: {
            text: 'A notice for the model',
            news: {
              conversationId: fixtureId(2),
              title: 'Payment outage',
              event: 'needs_decision',
            },
          },
        }),
      ],
    }),
  ),
});

export const QuotaUsedUp = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: after({
        event: 'failed',
        reason: 'quota_exhausted',
        model: MODEL,
      }),
    }),
    myModels({
      spentUsd: 20,
      quotaUsd: 20,
      remainingUsd: 0,
      exhausted: true,
    }),
  ),
});

export const ProviderFailure = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: after({
        event: 'failed',
        reason: 'provider_unavailable',
        model: MODEL,
      }),
    }),
  ),
});

export const Forked = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      thread: {
        ...conversationView().thread,
        forkedFrom: {
          threadId: fixtureId(2),
          title: 'Payment outage, 1 December',
          throughSeq: 2,
        },
      },
      entries: after({ event: 'forked' }),
    }),
  ),
});
