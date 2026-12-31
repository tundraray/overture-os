import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';

import { SelfLearningSettingsSchema } from '@overture-os/contracts';

import { expectBody } from './api';
import { apiRequest, type Session } from './session';

/** The hypothesis of a proposed version whose change is `change`. */
export function hypothesisOf(change: string) {
  return {
    observation: 'The past runs read the same data twice.',
    change,
    expectedEffect: 'Fewer tool calls at the same quality.',
    risk: 'A shorter prompt may skip a step.',
  };
}

const SETTINGS_PATH = '/admin/self-learning/settings';

/** The self-learning settings as the admin reads them. */
export function trainingSettings(app: INestApplication<App>, admin: Session) {
  return expectBody(
    apiRequest(app, admin, 'get', SETTINGS_PATH),
    200,
    SelfLearningSettingsSchema,
  );
}

/** What `run` returns with the training cap of the settings at `capUsd` while it runs. */
export async function withTrainingCap<T>(
  app: INestApplication<App>,
  admin: Session,
  capUsd: number,
  run: () => Promise<T>,
): Promise<T> {
  const settings = await trainingSettings(app, admin);

  const putCap = (trainingCapUsd: number) =>
    expectBody(
      apiRequest(app, admin, 'put', SETTINGS_PATH, {
        memoryIndexTokens: settings.memoryIndexTokens,
        trainingCapUsd,
        nightlyReview: settings.nightlyReview,
        trainingAttempts: settings.trainingAttempts,
        trainingPastTasks: settings.trainingPastTasks,
        qualityThreshold: settings.qualityThreshold,
        qualityDrop: settings.qualityDrop,
        vectorStore: { store: 'postgres' },
      }),
      200,
      SelfLearningSettingsSchema,
    );

  await putCap(capUsd);

  try {
    return await run();
  } finally {
    await putCap(settings.trainingCapUsd);
  }
}
