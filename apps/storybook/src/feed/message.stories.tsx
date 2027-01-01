import preview from '#.storybook/preview';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import {
  ask,
  chatOf,
  IMAGE,
  imageContent,
  REPORT,
  say,
  toolCall,
  turnOf,
} from '../testing/turns';

const MARKDOWN = `## Cause

The payment gateway answered in **31 seconds**, and the checkout waits for 30.

| Service | p95, ms | Errors |
| --- | ---: | ---: |
| checkout | 30 400 | 118 |
| gateway | 31 200 | 0 |

1. Raise the limit of the checkout to 45 seconds.
2. Retry once, not three times.

\`\`\`ts
const TIMEOUT_MS = 45_000;
\`\`\`

The wait grows with every retry:

$$
t = n \\cdot d
$$`;

const SAVE = toolCall('c1', 'save_file', { name: IMAGE.name });
const WRITE = toolCall('c2', 'save_file', { name: REPORT.name });

const meta = preview.meta({
  title: 'Blocks/Chat messages/Message',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'An answer of the agent: its text across the column without a bubble, then the row of actions with the time of the turn. The row is always in the Tab order; earlier answers show it on hover or focus, the last one and a touch screen always.',
      },
    },
  },
  ...reads(conversationView({ entries: [ask(), say(2, MARKDOWN)] })),
});

export const Markdown = meta.story();

/** Intermediate text and the files the agent saved stand where their calls were. */
export const WithFiles = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf(
        [
          [SAVE, { file: IMAGE }],
          [WRITE, { file: REPORT }],
        ],
        { text: 'I will draw the latency and put the rows into a table.' },
      ),
    }),
    imageContent,
  ),
});

/** A reply that has not sent its first word yet. */
export const Waiting = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working', waitReason: 'agent_limit' }),
      entries: [ask()],
    }),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
