import type {
  AgentNode,
  AwaitingCount,
  McpConnection,
  MentionOptionsResponse,
  PromptHistoryResponse,
  MyModels,
  NightlyReviewStarted,
  RecordSummary,
  AgentTasksView,
  ScheduleListResponse,
  SpendResponse,
  ThreadDocumentsView,
  ThreadFilesResponse,
  ThreadListResponse,
  TrainingState,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import {
  appearanceSettings,
  currentUser,
  fileSettings,
  modelDefaults,
  modelProviderView,
  runningAgentsSettings,
  selfLearningSettings,
  toolResultSettings,
} from './fixtures';

/**
 * Reads the shell makes on every mount whatever the test is about: the signed-in user (also
 * the probe of a closed live stream), the count of waiting decisions, the month's spend, the
 * user's MCP connections behind the menu's «to connect» dot, the agents of a
 * thread in the delete dialog (MC-26) and the user's models, read by «My access» (MA-02) and the
 * quota failure line (QS-01), and the library list behind the record labels of the conversation and of a
 * sub-agent's tab (custom-agents design-web.md, KD-2). The model providers and the model
 * defaults are read by the grant dialog, the company record editor and the «Models» section; a ready
 * `anthropic` keeps the models of today's tests selectable. The self-learning settings are read by the
 * «System» tab of «Agents and deep agents» (self-learning AS-01), whose «Run now» starts a review (daily-learning FR-06), and the running-agents limit by the same tab
 * (turn-context TC-07); the settings of large tool results by the
 * «MCP servers» list (tool-result-reading R-5), the file size limit by the last block of «Models» (conversation-files CF-10). A session's task list is read by a deep agent's tab and, for
 * the conversation's root, by the shell for the diagram panel; the conversation's documents by its panel, and its files and the user's schedules by the panel's Overview; every deep agent card reads its training state. Every shown conversation raises its «seen through» mark. The shell saves the browser's zone, which in vitest (`Europe/Berlin`) differs from the fixture user's. The `@` list of the composer reads the mention options, none by default. A test that cares overrides them with
 * `server.use(...)`.
 */
const shellDefaults = [
  http.get('/api/auth/me', () => HttpResponse.json(currentUser())),
  http.get('/api/agents/awaiting', () =>
    HttpResponse.json({ count: 0 } satisfies AwaitingCount),
  ),
  http.get('/api/spend', () =>
    HttpResponse.json({ month: '2026-11', costUsd: 0 } satisfies SpendResponse),
  ),
  http.get('/api/mcp/connections', () =>
    HttpResponse.json([] satisfies McpConnection[]),
  ),
  http.get('/api/threads/:threadId/agents', () =>
    HttpResponse.json([] satisfies AgentNode[]),
  ),
  http.get('/api/documents/:documentId/comments', () =>
    HttpResponse.json({ comments: [] }),
  ),
  http.get('/api/threads/:threadId/documents', () =>
    HttpResponse.json({ documents: [] } satisfies ThreadDocumentsView),
  ),
  http.get('/api/threads/:threadId/files', () =>
    HttpResponse.json({ files: [] } satisfies ThreadFilesResponse),
  ),
  http.get('/api/schedules', () =>
    HttpResponse.json({ schedules: [] } satisfies ScheduleListResponse),
  ),
  http.get('/api/mentions', () =>
    HttpResponse.json({
      conversations: [],
      documents: [],
      tasks: [],
    } satisfies MentionOptionsResponse),
  ),
  http.get('/api/prompts', () =>
    HttpResponse.json({
      prompts: [],
      nextCursor: null,
    } satisfies PromptHistoryResponse),
  ),
  http.get('/api/agents/:agentId/tasks', () =>
    HttpResponse.json({ tasks: [], delegations: [] } satisfies AgentTasksView),
  ),
  http.get('/api/access/models', () =>
    HttpResponse.json({
      month: '2026-11',
      models: [],
      startModel: null,
    } satisfies MyModels),
  ),
  http.get('/api/library', () =>
    HttpResponse.json([] satisfies RecordSummary[]),
  ),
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
  http.put('/api/auth/me/theme', () => new HttpResponse(null, { status: 204 })),
  http.put(
    '/api/auth/me/time-zone',
    () => new HttpResponse(null, { status: 204 }),
  ),
  http.put(
    '/api/threads/:threadId/seen',
    () => new HttpResponse(null, { status: 204 }),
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

/** The empty notification centre (attention-push KD-1): no conversation waits for the user. */
const EMPTY_CENTRE = {
  threads: [],
  pinned: null,
  sections: null,
  nextCursor: null,
  counts: { waitingForYou: 0, newAnswer: 0, failed: 0 },
} satisfies ThreadListResponse;

/**
 * GET /api/threads of a test that mounts the shell: the list as `resolver` answers it, while the shell's read of the
 * notification centre (`filter=attention`, attention-push KD-4) gets an empty centre — MSW matches the path only.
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
