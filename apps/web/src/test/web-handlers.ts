import { http, HttpResponse } from 'msw';

import {
  type NightlyReviewStarted,
  type ThreadListResponse,
  type TrainingState,
} from '@overture-os/contracts';
import { modelProviderView } from '@overture-os/contracts/testing';

import {
  appearanceSettings,
  fileSettings,
  modelDefaults,
  runningAgentsSettings,
  selfLearningSettings,
  toolResultSettings,
} from './fixtures';

/**
 * The reads of the admin screens and the training block, made whatever a test or a story is about: the model providers
 * and the model defaults are read by the grant dialog, the company record editor and the «Models» section; a ready
 * `anthropic` keeps the models selectable. The self-learning settings are read by the «System» tab of «Agents and deep
 * agents», whose «Run now» starts a review, and the running-agents limit by the same tab; the settings of large tool
 * results by the «MCP servers» list, the file size limit by the last block of «Models»; every deep agent's page reads
 * its trainings.
 */
export const webHandlers = [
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
 * GET /api/threads of a test or a story that mounts the shell: the list as `resolver` answers it, while the shell's read of the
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
