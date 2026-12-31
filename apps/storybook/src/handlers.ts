import { http, HttpResponse, sse } from 'msw';
import type { SetupWorker } from 'msw/browser';

import type {
  ConversationView,
  CurrentUser,
  MyModels,
} from '@overture-os/contracts';
import {
  conversationView,
  currentUser,
  PLAIN_MY_MODEL,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';
import { readTheme } from '@overture-os/ui';

import { threadListHandler, webHandlers } from '@/test/web-handlers';
import { shellHandlers } from '@ui/testing/shell-handlers';

/** The signed-in user, with the theme of the toolbar as their own: the shell repaints the page in the user's theme. */
export const signedIn = (overrides: Partial<CurrentUser> = {}) =>
  http.get('/api/auth/me', () =>
    HttpResponse.json(currentUser({ theme: readTheme(), ...overrides })),
  );

export const MODEL = 'anthropic/claude-haiku-4-5';
const FIXTURE_MODEL = conversationView().chat.model;

/**
 * The reads of one conversation, for `Conversation`, `InConversation`, `WaitingCards` and `WebShell`. A view that names
 * no model of its own runs on the one the user may choose.
 */
export const conversationHandlers = (view: ConversationView) => {
  const { thread, chat } = view;
  const model = chat.model === FIXTURE_MODEL ? MODEL : chat.model;

  return [
    http.get(`/api/threads/${thread.id}`, () => HttpResponse.json(thread)),
    http.get(`/api/threads/${thread.id}/history`, () =>
      HttpResponse.json({ ...view, chat: { ...chat, model } }),
    ),
  ];
};

/** The one model the user may choose, so the message field sends, with its quota changed by `quota`. */
export const myModels = (
  quota: Partial<MyModels['models'][number]> = {},
  month = '2026-11',
) =>
  http.get('/api/access/models', () =>
    HttpResponse.json({
      month,
      models: [
        {
          ...PLAIN_MY_MODEL,
          model: MODEL,
          name: 'Claude Haiku 4.5',
          unavailableReason: null,
          spentUsd: 0,
          quotaUsd: null,
          remainingUsd: null,
          exhausted: false,
          ...quota,
        },
      ],
      startModel: MODEL,
    } satisfies MyModels),
  );

type Handlers = Parameters<SetupWorker['use']>;

/** A story that answers with `handlers` over the ones every story starts from. */
export const uses = (...handlers: Handlers) => ({
  beforeEach: ({ msw }: { msw: Pick<SetupWorker, 'use'> }) => {
    msw.use(...handlers);
  },
});

/** `uses` for a story that also needs `setUp` before it, such as a tab of the side panel left open. */
export const usesAfter = (setUp: () => void, ...handlers: Handlers) => ({
  beforeEach: (context: { msw: Pick<SetupWorker, 'use'> }) => {
    uses(...handlers).beforeEach(context);
    setUp();
  },
});

/** A story of the conversation `view`, with the other answers it needs. */
export const reads = (view: ConversationView, ...handlers: Handlers) =>
  uses(...conversationHandlers(view), ...handlers);

/** The answers every story starts from; a story replaces one with `msw.use(...)`. */
export const defaultHandlers = [
  signedIn(),
  // The live stream opens and stays silent: a story shows a moment, not a flow.
  sse<{ ready: unknown }>('/api/events', ({ client }) =>
    client.send({ event: 'ready', data: {} }),
  ),
  threadListHandler(() => HttpResponse.json(threadList([]))),
  http.get('/api/threads/:threadId', ({ params }) =>
    HttpResponse.json(threadSummary({ id: String(params['threadId']) })),
  ),
  myModels(),
  ...shellHandlers,
  ...webHandlers,
];
