import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import type { TrainingCardPartData } from '@overture-os/client';
import type { TrainingRound, TrainingView } from '@overture-os/contracts';
import {
  conversationView,
  FIXTURE_TIME,
  fixtureId,
} from '@overture-os/contracts/testing';

import {
  TrainingCompact,
  TrainingRoundLine,
} from '@ui/features/training/training-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { Conversation } from '../environments';
import { reads } from '../handlers';
import { toolCall, turnOf } from '../testing/turns';

const AGENT = fixtureId(7);

const ROUND: TrainingRound = {
  attempts: 3,
  recommended: [{ version: 4, attempt: 2, as: ['quality'] }],
  baseVersion: 3,
  roundEnd: 'attempt_limit',
};

const CARD: TrainingCardPartData = {
  number: 1,
  name: 'Log review',
  last: false,
  result: ROUND,
};

const ended = (result: TrainingRound | null, last = false) => ({
  args: { data: { ...CARD, result, last } },
});

const meta = preview.meta({
  title: 'Blocks/Chat cards/Training card',
  component: TrainingCompact,
  args: { data: CARD, onOpen: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A training in its conversation. The latest card follows the training: its status, the task in progress and the result; an earlier card keeps the result of its round. “Open” shows the one “Training” tab of the conversation. The line under the feed text, `TrainingRoundLine`, is the trainer’s result of a round and stays after the next training.',
      },
    },
  },
});

export const Recommended = meta.story();

export const TwoRecommended = meta.story(
  ended({
    ...ROUND,
    recommended: [
      { version: 4, attempt: 1, as: ['quality'] },
      { version: 5, attempt: 3, as: ['cost'] },
    ],
  }),
);

export const NoneBetter = meta.story(ended({ ...ROUND, recommended: [] }));

export const Budget = meta.story(
  ended({ ...ROUND, recommended: [], roundEnd: 'budget' }),
);

export const LowCoverage = meta.story(
  ended({ ...ROUND, recommended: [], roundEnd: 'low_coverage' }),
);

/** An earlier training that left no result. */
export const NoResult = meta.story(ended(null));

export const RoundLine = meta.story({
  render: () => (
    <div className="flex flex-col gap-2">
      <TrainingRoundLine data={{ createdAt: FIXTURE_TIME, result: ROUND }} />
      <TrainingRoundLine data={{ createdAt: FIXTURE_TIME, result: null }} />
    </div>
  ),
});

const TRAINING = fixtureId(31);

const training = (overrides: Partial<TrainingView>) =>
  http.get('/api/library/:id/training/:trainingId', () =>
    HttpResponse.json({
      startedAt: FIXTURE_TIME,
      round: 1,
      baseVersion: 3,
      status: 'running',
      failureReason: null,
      cappedAt: null,
      spentUsd: 0.4,
      capUsd: 2,
      pool: [
        {
          number: 1,
          subject: 'Replay the checkout incident',
          status: 'in_progress',
        },
      ],
      activeVersion: 3,
      goal: null,
      attemptLimit: 3,
      openAttempt: null,
      base: {
        model: 'anthropic/claude-haiku-4-5',
        servers: ['logs'],
        prompt: 'Find the causes of the errors.',
        subagents: [],
        scripts: [],
        procedures: [],
        skills: [],
      },
      tasks: [],
      attempts: [],
      payback: null,
      roundEnd: null,
      ...overrides,
    }),
  );

const OWN = conversationView({
  thread: { ...conversationView().thread, id: 't1' },
  training: {
    agentId: AGENT,
    trainingId: TRAINING,
    isRoot: true,
    testRun: false,
    run: null,
    closedReason: null,
    agentName: 'Log review',
    round: 1,
  },
  entries: turnOf([[toolCall('c1', 'search', {}), {}]]),
});

/** The latest card in its conversation follows the running training. */
export const Running = meta.story({
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  render: () => <Conversation threadId="t1" />,
  ...reads(OWN, training({})),
});
