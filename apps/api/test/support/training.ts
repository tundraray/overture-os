import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';

import { userText, type ScriptedReply } from '@overture-os/agents/testing';
import {
  QualityDimensionSchema,
  TrainingViewSchema,
  type TrainingView,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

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

const SHOWN_ANSWER =
  /<data source="answer (\d+)" author="[^"]*">\n([\s\S]*?)\n<\/data>/g;

/**
 * The judge's final answer on a task of one criterion, by the answers its task carries: one that is `good` meets the
 * criterion with every dimension at 4, any other misses it with a critical error.
 */
export function judgeReplyOf(
  good: (answer: string) => boolean,
): Extract<ScriptedReply, (...args: never[]) => unknown> {
  return (messages) => {
    const text = messages
      .flatMap((message) =>
        message.role === 'user' ? [userText(message.content)] : [],
      )
      .join('\n');

    return {
      text: JSON.stringify(
        Object.fromEntries(
          [...text.matchAll(SHOWN_ANSWER)].flatMap(
            ([, number = '', answer = '']) => {
              const met = good(answer);
              return [
                [
                  'criterion_1',
                  met ? 'met: It is there.' : 'not_met: It lacks.',
                ],
                ...QualityDimensionSchema.options.map((dimension) => [
                  dimension,
                  met ? '4' : '1',
                ]),
                ['critical', met ? 'none' : 'The answer misses the result.'],
              ].map(([field, value]) => [`answer_${number}_${field}`, value]);
            },
          ),
        ),
      ),
    };
  };
}

/** The view of a training, of an existing agent or a new one, as its starter reads it. */
export function trainingView(
  app: INestApplication<App>,
  session: Session,
  trainingId: string,
): Promise<TrainingView> {
  return expectBody(
    apiRequest(app, session, 'get', `/trainings/${trainingId}`),
    200,
    TrainingViewSchema,
  );
}

export function untilTraining(
  app: INestApplication<App>,
  session: Session,
  trainingId: string,
  until: (view: TrainingView) => boolean,
  what: string,
): Promise<TrainingView> {
  return waitFor(
    () => trainingView(app, session, trainingId),
    until,
    `training ${trainingId}: ${what}`,
    90_000,
  );
}

/** The switch of a training's version `version`. */
export function activateVersion(
  app: INestApplication<App>,
  session: Session,
  trainingId: string,
  version: number,
) {
  return apiRequest(app, session, 'post', `/trainings/${trainingId}/activate`, {
    version,
  });
}
