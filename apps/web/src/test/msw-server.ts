import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { toast } from 'sonner';

import { type HistoryEntry, type ThreadSummary } from '@overture-os/contracts';
import {
  agentNode,
  conversationView,
  threadList,
} from '@overture-os/contracts/testing';
import { shellHandlers } from '@overture-os/ui/testing';

import { threadListHandler, webHandlers } from './web-handlers';

/**
 * Shared MSW server for every test. Apart from the default reads, each test declares the API
 * responses it relies on with `server.use(...)`, and any request without a handler fails the test
 * (`onUnhandledRequest: 'error'` in setup.ts). `resetHandlers()` keeps the defaults.
 */
export const server = setupServer(...shellHandlers, ...webHandlers);

/** Row boundary inside a long scenario: the toasts and the handlers the row stacked do not reach the next row. */
export function resetRow(): void {
  toast.dismiss();
  server.resetHandlers();
}

/**
 * A conversation that can be forked into `branch`. While `busy` a subagent of it works; `forkAnswer` says whether the
 * next fork is refused; `forkBodies` holds the bodies sent.
 */
export function serveForkableThread({
  thread,
  entries,
  branch,
}: {
  thread: ThreadSummary;
  entries: HistoryEntry[];
  branch: ThreadSummary;
}) {
  const fork = {
    busy: true,
    forkAnswer: 'refused' as 'refused' | 'created',
    forkBodies: [] as unknown[],
  };

  server.use(
    threadListHandler(() => HttpResponse.json(threadList([thread]))),
    http.get(`/api/threads/${thread.id}`, () => HttpResponse.json(thread)),
    http.get(`/api/threads/${thread.id}/history`, () =>
      HttpResponse.json(
        conversationView({
          thread,
          entries,
          // A subagent still works: the server would refuse the fork.
          agents: fork.busy
            ? [agentNode({ agentId: 'a1', status: 'working' })]
            : [],
        }),
      ),
    ),
    http.post(`/api/threads/${thread.id}/fork`, async ({ request }) => {
      fork.forkBodies.push(await request.json());

      return fork.forkAnswer === 'refused'
        ? HttpResponse.json(
            {
              statusCode: 409,
              message: 'The conversation cannot be forked now',
              errorCode: 'FORK_REFUSED',
              reason: 'answering',
            },
            { status: 409 },
          )
        : HttpResponse.json(branch, { status: 201 });
    }),
  );

  return fork;
}
