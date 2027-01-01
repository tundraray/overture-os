import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask, chatOf, say, toolCall, turnOf } from '../testing/turns';

const ANSWERED = conversationView({
  entries: turnOf([
    [
      toolCall('c1', 'search', { query: 'timeout' }, { server: 'logs' }),
      { text: '42 records' },
    ],
  ]),
});

const LONG = conversationView({
  entries: Array.from({ length: 8 }, (_, index) => [
    ask(index * 2 + 1, `What happened on day ${index + 1}?`),
    say(
      index * 2 + 2,
      'The gateway was slow for a few minutes in the evening. The retries filled the queue, and the checkout waited for its turn longer than its own limit.',
    ),
  ]).flat(),
});

const meta = preview.meta({
  title: 'Blocks/Chat messages/Thread',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The feed of a conversation over its message field: one message of the user and one answer per turn, with the work of the agent above the text of the answer.',
      },
    },
  },
  ...reads(ANSWERED),
});

export const Answered = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/threads/t1/history', () => delay('infinite')));
  },
});

/** A new chat: the greeting and the centred field. */
export const NewChat = meta.story({
  args: { threadId: undefined },
  tags: ['!autodocs'],
});

/** A long conversation opens at its end; “Down” appears once the reader scrolls up. */
export const LongFeed = meta.story({
  tags: ['!autodocs'],
  ...reads(LONG),
});

export const EarlierMessages = meta.story({
  tags: ['!autodocs'],
  ...reads({ ...LONG, hasOlder: true }),
});

/** The agent works: “Interrupt” stands next to “Send”. */
export const Working = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: [ask()],
      pending: [],
    }),
  ),
});

export const Unread = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: [
        ask(),
        say(2),
        historyEntry({
          kind: 'user_message',
          seq: 3,
          content: { text: 'Raise the limit to 45 seconds' },
        }),
        say(4, 'Done: the checkout now waits for 45 seconds.'),
      ],
      seenThroughSeq: 2,
    }),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
