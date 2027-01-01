import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import {
  conversationView,
  threadSummary,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { savePanelTab } from '@/test/panel';
import { WebShell } from '../environments';
import { conversationHandlers, usesAfter, type uses } from '../handlers';

import { list, TALK } from './data';

const main = conversationHandlers(conversationView({ entries: TALK }));

const beside = conversationHandlers(
  conversationView({
    thread: threadSummary({ id: 't2', title: 'Draft of the weekly report' }),
    entries: TALK,
  }),
);

const open = (...handlers: Parameters<typeof uses>) =>
  usesAfter(
    () => savePanelTab('t1', { kind: 'beside', threadId: 't2' }),
    ...handlers,
  );

const meta = preview.meta({
  title: 'Blocks/Side panel/Beside tab',
  render: () => <WebShell path="/chat/t1" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `Another conversation in a tab of the side panel, with its own feed and message field. It is followed live and marked read as the main one is.

- The row over the feed names the conversation and opens it in the main area.
- A conversation that was deleted or is closed to the user says it no longer exists, with what was typed to copy; a failed first read offers "Try again".`,
      },
    },
  },
  ...open(list(), ...main, ...beside),
});

export const Open = meta.story();

export const Gone = meta.story({
  tags: ['!autodocs'],
  ...open(
    list(),
    ...main,
    http.get('/api/threads/t2', () =>
      apiError(404, 'THREAD_NOT_FOUND', 'Not found'),
    ),
    http.get('/api/threads/t2/history', () =>
      apiError(404, 'THREAD_NOT_FOUND', 'Not found'),
    ),
  ),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...open(
    list(),
    ...main,
    http.get('/api/threads/t2', () =>
      HttpResponse.json(threadSummary({ id: 't2' })),
    ),
    http.get(
      '/api/threads/t2/history',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...open(
    list(),
    ...main,
    http.get('/api/threads/t2/history', () => delay('infinite')),
  ),
});
