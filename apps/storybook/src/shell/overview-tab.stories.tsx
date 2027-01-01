import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { WebShell } from '../environments';
import { conversationHandlers, uses, usesAfter } from '../handlers';
import { openOverview } from '../testing/conversation-list';
import { text } from '../testing/play';

import { list, TALK } from './data';
import { busyConversation } from './overview-data';

const meta = preview.meta({
  title: 'Blocks/Side panel/Overview tab',
  render: () => <WebShell path="/chat/t1" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `"Overview", the first tab of the side panel: a widget for each kind of data the conversation has, in one order: waiting for you, agents, plan, documents, files, scheduled, tasks, branches, allowed in this conversation.

- A kind with nothing has no widget; a conversation with nothing says so.
- Each widget reads on its own: one that failed offers "Try again" and the others stay.
- When a focused row leaves, focus goes to the nearest row below, else above, else to the "Overview" tab.`,
      },
    },
  },
});

export const Filled = meta.story(
  usesAfter(openOverview, ...busyConversation()),
);

export const Nothing = meta.story({
  tags: ['!autodocs'],
  ...usesAfter(
    openOverview,
    list(),
    ...conversationHandlers(conversationView({ entries: TALK })),
  ),
});

export const PartsLoadingAndFailed = meta.story({
  tags: ['!autodocs'],
  ...usesAfter(
    openOverview,
    http.get('/api/threads/:threadId/documents', () => delay('infinite')),
    http.get(
      '/api/threads/:threadId/files',
      () => new HttpResponse(null, { status: 500 }),
    ),
    ...busyConversation(),
  ),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...uses(...busyConversation()),
  play: async () => {
    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: text('shell.panel.open') },
        { timeout: 5000 },
      ),
    );
  },
});
