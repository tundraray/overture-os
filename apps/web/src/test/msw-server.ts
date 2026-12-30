import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

import type {
  NightlyReviewStarted,
  ThreadListResponse,
  TrainingState,
} from '@overture-os/contracts';
import { modelProviderView } from '@overture-os/contracts/testing';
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
 * tab of «Agents and deep agents» (self-learning AS-01), whose «Run now» starts a review (daily-learning FR-06), and
 * the running-agents limit by the same tab (turn-context TC-07); the settings of large tool results by the «MCP
 * servers» list (tool-result-reading R-5), the file size limit by the last block of «Models» (conversation-files
 * CF-10); every deep agent's page reads its trainings. A test that needs another answer replaces one with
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

/** The empty notification centre (attention-push KD-1): no conversation waits for the user. */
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
