import preview from '#.storybook/preview';

import {
  conversationView,
  historyEntry,
  threadSummary,
} from '@overture-os/contracts/testing';

import { NewDivider } from '@ui/features/chat/cards/event-line';
import { Conversation } from '../environments';
import { conversationHandlers } from '../handlers';

const fork = (title: string | null, threadId: string | null) =>
  conversationView({
    thread: threadSummary({
      id: 't1',
      forkedFrom: { threadId, title, throughSeq: 2 },
    }),
    entries: [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Why did the checkout time out?' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'The payment gateway answered in 31 seconds.' },
      }),
      historyEntry({
        kind: 'event',
        seq: 3,
        content: { event: 'forked' },
      }),
      historyEntry({
        kind: 'user_message',
        seq: 4,
        content: { text: 'Try a longer timeout.' },
      }),
    ],
  });

const FORK = fork('Review of the checkout', 't0');

const meta = preview.meta({
  title: 'Blocks/Chat notices/Feed divider',
  component: Conversation,
  args: { threadId: FORK.thread.id },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'A boundary in the feed that is not a message: where the history taken from another conversation ends, or where the unread part begins. The divider is the only mark: messages on both sides look the same.',
          '',
          '- A fork names its source by its current title, not cut, with a link; a deleted source has no link; a history from an export file says it was imported.',
          '- "New messages" stands before the first unread message and is gone, or moves, the next time the conversation opens.',
          '- It is a paragraph between messages; lines and icon are hidden from a screen reader. Tab stops only on the link, Enter opens the source. The text carries the boundary, not the lines.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(FORK));
  },
});

export const Fork = meta.story();

export const SourceDeleted = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(fork(null, 't0')));
  },
});

export const Imported = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(fork(null, null)));
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

export const NewMessages = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <div className="mx-auto max-w-2xl p-4">
      <NewDivider />
    </div>
  ),
});
