import preview from '#.storybook/preview';

import {
  confirmation,
  conversationView,
  historyEntry,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { chatOf, say, Step, toolCall, turnOf } from '../testing/turns';

const search = toolCall(
  'c1',
  'find_incidents',
  { service: 'payments' },
  { server: 'incidents', toolTitle: 'Find incidents' },
);

const logs = toolCall('c2', 'search', { query: 'timeout' }, { server: 'logs' });

const STEPS: Step[] = [
  [search, { text: '2 incidents' }],
  [logs, { text: '42 records' }],
];

const DONE = conversationView({
  entries: turnOf(STEPS, {
    reasoning: 'First the incidents, then the logs of the gateway.',
    text: 'I found the on-call rules and now check the logs of the gateway.',
  }),
});

const working = (entries: ReturnType<typeof turnOf>) =>
  conversationView({ chat: chatOf({ status: 'working' }), entries });

const meta = preview.meta({
  title: 'Blocks/Agent steps/Run activity',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `All the work of a turn is one chain at the top of the answer: every reasoning and call under one line, hidden while the line is closed. Under it the turn reads as text: intermediate text, results with a view of their own and the final answer. A chain of one step has no line: that step's row stands instead. Agents are not counted: their block stays in the text.

**Words.** While the turn goes on the line reads “Working”, the name of the running call, or the thought: the last heading of the reasoning, else its last finished sentence, on one line. Between two thoughts one stays at least 2 seconds. A waiting call and a background script are never named as the step; a call that waits for the user stands below the chain. Numbers are whole phrases with every plural form.

**Keyboard.** Tab goes to the line and then through the text of the turn and its results; in an open chain it goes through every step first. Enter and Space open it; it is closed by default and again after a reload, and a search match opens the chain and its step. Focus stays on the line, and a focused element never hides under the line stuck to the top.

**Announcements.** The line is not a live region: running calls and new steps are not announced. The shell's only polite region says “Thinking: …” at most once in 10 seconds.`,
      },
    },
  },
  ...reads(DONE),
});

export const Done = meta.story();

export const Open = meta.story({
  tags: ['!autodocs'],
  play: press('[data-slot="chain-trigger"]'),
});

export const RunningCall = meta.story({
  tags: ['!autodocs'],
  ...reads(
    working(
      turnOf(
        [
          [search, { text: '2 incidents' }],
          [{ ...logs, state: 'sending' }, null],
        ],
        { answer: null },
      ),
    ),
  ),
});

export const Thought = meta.story({
  tags: ['!autodocs'],
  ...reads(
    working([
      ...turnOf(STEPS, { answer: null }),
      say(
        9,
        '',
        [],
        '**Comparing the answer times** of the gateway with the limit of the checkout.',
      ),
    ]),
  ),
});

export const WaitingForYou = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'awaiting_confirmation' }),
      entries: turnOf(
        [
          ...STEPS,
          [
            toolCall(
              'c3',
              'create_ticket',
              { title: 'Checkout timeout' },
              { server: 'backoffice', state: 'awaiting_confirmation' },
            ),
            null,
          ],
        ],
        { answer: null },
      ),
      decisions: [
        confirmation({ decisionId: 'd1', agentId: 'root', callId: 'c3' }),
      ],
    }),
  ),
});

export const WithErrors = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([
        [search, { outcome: 'tool_error', text: null }],
        [logs, { outcome: 'transport_failure', text: null }],
      ]),
    }),
  ),
});

export const Interrupted = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'interrupted' }),
      entries: [
        ...turnOf(STEPS, { answer: null }),
        historyEntry({ kind: 'event', seq: 40 }),
      ],
    }),
  ),
});

/** The turn failed: its work stays, the reason stands under it. */
export const FailedTurn = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'failed' }),
      entries: [
        ...turnOf(STEPS, { answer: null }),
        historyEntry({
          kind: 'event',
          seq: 40,
          content: { event: 'failed', reason: 'turn_limit', model: null },
        }),
      ],
    }),
  ),
});

/** A turn of one call has no line of the chain: the call's own row stands. */
export const OneStep = meta.story({
  tags: ['!autodocs'],
  ...reads(conversationView({ entries: turnOf([[logs, {}]]) })),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
