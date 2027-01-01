import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import type { OutlineRow } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { OutlineTab } from '@ui/features/shell/workspace/outline-tab';
import { InShell } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { hoursAgo } from '../testing/hours-ago';
import { text } from '../testing/play';

const ROWS: OutlineRow[] = [
  {
    seq: 1,
    author: 'user',
    text: 'Why did the checkout time out last night?',
    files: [],
    at: hoursAgo(3),
  },
  {
    seq: 2,
    author: 'agent',
    text: 'The payment gateway answered in **31 seconds**, and the checkout waits for 30.',
    files: [],
    at: hoursAgo(3),
  },
  { seq: 3, author: 'user', text: '', files: ['gateway.log'], at: hoursAgo(2) },
  { seq: 4, author: 'agent', text: '', files: [], at: hoursAgo(1) },
];

const outline = (rows: OutlineRow[]) =>
  http.get('/api/threads/:threadId/outline', () => HttpResponse.json({ rows }));

const meta = preview.meta({
  title: 'Blocks/Chat header/Conversation outline',
  component: OutlineTab,
  args: { threadId: 't1' },
  decorators: [
    (Story) => (
      <InShell path="/chat/t1">
        <div className="h-[30rem] w-96 overflow-y-auto p-3">
          <Story />
        </div>
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The outline of a conversation in the side panel: one line for every message of the user and every answer of the main agent, to jump to it. It lists the whole conversation, the messages the feed has not loaded yet too. The steps of the agent's work belong to the feed and its plan to the "Plan" view, not here.

- The filter "All", "Mine", "Agent's" is a radio group named "Whose messages"; the list is named "Conversation outline". A row is named "{author}, {time}: {text}", with ", has attachment".
- A line is the start of the message without markup, not translated; without text the file names, or "Answer without text". The author is "You" or "Chat".
- An empty filter says so in its own words: "You have no messages here yet", "No agent answers yet".
- Tab enters the filter, then the chosen row or else the last one. ↑ and ↓ walk the rows, Home and End go to the ends, Enter or Space shows the message. The chosen row has \`aria-current\`.
- Focus stays on the row; below 768 px the panel closes and the message takes focus. New rows are not announced.`,
      },
    },
  },
  ...uses(...conversationHandlers(conversationView()), outline(ROWS)),
});

export const Filled = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/threads/:threadId/outline', () => delay('infinite'))),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(outline([])),
});

export const EmptyFilter = meta.story({
  tags: ['!autodocs'],
  play: async () => {
    await userEvent.click(
      await screen.findByRole('radio', {
        name: text('shell.panel.outline.filters.agent'),
      }),
    );
  },
  ...uses(outline(ROWS.slice(0, 1))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get(
      '/api/threads/:threadId/outline',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
});
