import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { toast } from 'sonner';

import {
  type ConversationView,
  type HistoryEntry,
  type NightlyReviewStarted,
  type ThreadListResponse,
  type ThreadSummary,
  type TrainingState,
} from '@overture-os/contracts';
import {
  agentNode,
  conversationView,
  modelProviderView,
  threadList,
} from '@overture-os/contracts/testing';
import { shellHandlers } from '@overture-os/ui/testing';

import {
  appearanceSettings,
  fileSettings,
  modelDefaults,
  runningAgentsSettings,
  selfLearningSettings,
  toolResultSettings,
} from './fixtures';

/**
 * The shell's reads and those of the admin screens and the training block, made whatever the test is about: the model
 * providers and the model defaults are read by the grant dialog, the company record editor and the «Models» section; a
 * ready `anthropic` keeps the models of today's tests selectable. The self-learning settings are read by the «System»
 * tab of «Agents and deep agents», whose «Run now» starts a review, and
 * the running-agents limit by the same tab; the settings of large tool results by the «MCP
 * servers» list (tool-result-reading R-5), the file size limit by the last block of «Models»; every deep agent's page
 * reads its trainings. A test that needs another answer replaces one with
 * `server.use(...)`.
 */
const shellDefaults = [
  ...shellHandlers,
  http.get('/api/admin/model-providers', () =>
    HttpResponse.json([modelProviderView()]),
  ),
  http.get('/api/admin/model-defaults', () =>
    HttpResponse.json(modelDefaults()),
  ),
  http.get('/api/admin/self-learning/settings', () =>
    HttpResponse.json(selfLearningSettings()),
  ),
  http.post('/api/admin/self-learning/review', () =>
    HttpResponse.json({
      startedAt: '2026-12-05T09:30:00.000Z',
    } satisfies NightlyReviewStarted),
  ),
  http.get('/api/admin/settings/running-agents', () =>
    HttpResponse.json(runningAgentsSettings()),
  ),
  http.get('/api/admin/tool-results/settings', () =>
    HttpResponse.json(toolResultSettings()),
  ),
  http.get('/api/admin/files', () => HttpResponse.json(fileSettings())),
  http.get('/api/admin/appearance/settings', () =>
    HttpResponse.json(appearanceSettings()),
  ),
  http.get('/api/library/:id/training', () =>
    HttpResponse.json({
      canTrain: false,
      selfLearning: false,
      capUsd: 2,
      attemptLimit: 3,
      running: null,
      lastFinished: null,
    } satisfies TrainingState),
  ),
];

/**
 * Shared MSW server for every test. Apart from the shell defaults above, each test declares the API
 * responses it relies on with `server.use(...)`, and any request without a handler fails the test
 * (`onUnhandledRequest: 'error'` in setup.ts). `resetHandlers()` keeps the defaults.
 */
export const server = setupServer(...shellDefaults);

/** The empty notification centre: no conversation waits for the user. */
const EMPTY_CENTRE = {
  threads: [],
  pinned: null,
  sections: null,
  nextCursor: null,
  counts: { waitingForYou: 0, newAnswer: 0, failed: 0 },
  assistant: null,
} satisfies ThreadListResponse;

/**
 * GET /api/threads of a test that mounts the shell: the list as `resolver` answers it, while the shell's read of the
 * notification centre gets an empty centre — MSW matches the path only.
 */
export function threadListHandler(
  resolver: Parameters<typeof http.get>[1],
): ReturnType<typeof http.get> {
  return http.get('/api/threads', (info) =>
    new URL(info.request.url).searchParams.get('filter') === 'attention'
      ? HttpResponse.json(EMPTY_CENTRE)
      : resolver(info),
  );
}

/** Row boundary inside a long scenario: the toasts and the handlers the row stacked do not reach the next row. */
export function resetRow(): void {
  toast.dismiss();
  server.resetHandlers();
}

/** The reads of one conversation: the list, its row and its history after `afterSeq`, as `view` answers at that moment. */
export function conversationHandlers(
  thread: ThreadSummary,
  view: () => ConversationView,
) {
  return [
    threadListHandler(() => HttpResponse.json(threadList([thread]))),
    http.get(`/api/threads/${thread.id}`, () => HttpResponse.json(thread)),
    http.get(`/api/threads/${thread.id}/history`, ({ request }) => {
      const afterSeq = Number(
        new URL(request.url).searchParams.get('afterSeq'),
      );

      const held = view();

      return HttpResponse.json({
        ...held,
        entries: held.entries.filter((entry) => entry.seq > afterSeq),
      });
    }),
  ];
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
