import preview from '#.storybook/preview';

import type { PendingMessage } from '@overture-os/contracts';
import {
  confirmation,
  conversationView,
  fixtureId,
  pendingMessage,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask, chatOf, REPORT, say, toolCall } from '../testing/turns';

const user = (index: number, text: string, extra = {}) =>
  pendingMessage({ messageId: fixtureId(60 + index), text, ...extra });

const working = (pending: PendingMessage[]) =>
  reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: [ask()],
      pending,
    }),
  );

const TWO = [
  user(1, 'Look at the retries as well'),
  user(2, 'And compare with these rows', { files: [REPORT] }),
];

const meta = preview.meta({
  title: 'Blocks/Chat composer/Message queue',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `What the agent has accepted and not yet received, above the field.

**When.** A message sent while the agent works, an instruction of a parent and the report of an agent or a script wait here. A delivered one leaves the tray and appears in the feed. Its rows cannot be acted on.

**Order above the field.** The archive strip, scheduled messages, the tree of agents, this queue, the waiting cards, the field. The area takes at most half of the height. Below 768px, while cards wait, the queue and the scheduled messages fold to their headers. An open card of the assistant’s own conversation does not hold messages, except a request of an MCP server.

**Text.** The user’s text is shown as it is, files are counted after “ · ”, a script’s outcome reads “Report”. A scheduled row reads “{time}, {start}” with “, not sent: {reason}” when refused; times are “today, 18:00”, “tomorrow, 09:00”, “3 Dec, 09:00” in the browser’s zone. Three rows, then “N more”.

**Keyboard.** Only “To the request”, which opens the earliest waiting card, and the header of the folded tray take focus in the queue. “Send now” and “Delete” act without a confirmation; after a delete the focus goes to the next row’s “Send now”, else the previous one, else the field. “Restore” (named “Restore conversation from archive”) returns the focus to the field. The head of a waiting card is a button (\`aria-expanded\`); after an answer the focus goes to the next head or the field, and a new card does not take it.

**Announcements.** The regions “Waiting for delivery”, “Scheduled messages”, “Archived conversation” and “Waiting for your answer”. A new message of the user is announced once (“A message is waiting to be delivered”), its delivery is not; a waiting card is announced once as “Waiting for your answer: {title}”; the archive strip is not announced.`,
      },
    },
  },
  ...working(TWO),
});

export const Queued = meta.story();

/** The queue holds while the agent waits for a decision; “To the request” leads to the card. */
export const Blocked = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'awaiting_confirmation' }),
      entries: [
        ask(),
        say(2, '', [
          toolCall(
            'c1',
            'create_ticket',
            { title: 'Checkout timeout' },
            { server: 'backoffice', state: 'awaiting_confirmation' },
          ),
        ]),
      ],
      decisions: [
        confirmation({ decisionId: 'd1', agentId: 'root', callId: 'c1' }),
      ],
      pending: TWO,
    }),
  ),
});

export const Reports = meta.story({
  tags: ['!autodocs'],
  ...working([
    user(3, 'Check only the checkout service', { source: 'parent' }),
    {
      source: 'report',
      agentDescription: 'Compare the releases of the week',
      messageId: fixtureId(64),
      createdAt: new Date(0).toISOString(),
    },
  ]),
});

export const Many = meta.story({
  tags: ['!autodocs'],
  ...working(
    Array.from({ length: 6 }, (_, index) =>
      user(
        index,
        `Message ${index + 1}: also look at the retries of the checkout and the queue of the gateway`,
      ),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
