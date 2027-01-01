import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import type { TrainingState } from '@overture-os/contracts';
import { FIXTURE_TIME } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { TrainingBlock } from '@ui/features/training/training-block';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { pressButton, text } from '../testing/play';

import { AGENT, TRAINING } from './data';

const STATE: TrainingState = {
  canTrain: true,
  selfLearning: true,
  capUsd: 2,
  attemptLimit: 3,
  running: null,
  lastFinished: null,
};

const state = (overrides: Partial<TrainingState> = {}) =>
  http.get('/api/library/:id/training', () =>
    HttpResponse.json({ ...STATE, ...overrides }),
  );

const meta = preview.meta({
  title: 'Blocks/Training/Training block',
  component: TrainingBlock,
  args: { id: AGENT, name: 'Log review', selfLearning: null },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-md">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'Training on the card of a deep agent: “Train” with what it may spend, the running training, and the last finished one. Shown only to someone who may train the agent, and only while self-learning is on; where the card has no switch of its own, a line says whether it is on.',
          '',
          '- “Train” opens a window with an optional goal and the spending limit. A blank goal is not sent. A refusal stays in the window as a form error and keeps the goal.',
          '- While one training runs there is no second “Train”. Only the person who started it gets the link to its conversation.',
          '- The links open the training’s conversation with its “Training” tab.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(state());
  },
});

export const Ready = meta.story();

export const SelfLearningOff = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(state({ selfLearning: false }));
  },
});

export const Running = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      state({
        running: {
          id: TRAINING,
          startedAt: FIXTURE_TIME,
          spentUsd: 0.4,
          capUsd: 2,
          startedByMe: true,
        },
        lastFinished: {
          id: TRAINING,
          finishedAt: FIXTURE_TIME,
          status: 'done',
          recommended: false,
        },
      }),
    );
  },
});

export const LastRecommended = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      state({
        lastFinished: {
          id: TRAINING,
          finishedAt: FIXTURE_TIME,
          status: 'done',
          recommended: true,
        },
      }),
    );
  },
});

export const StartWindow = meta.story({
  tags: ['!autodocs'],
  play: pressButton(() => text('library.training.train')),
});

export const StartRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/library/:id/training', () =>
        apiError(409, 'TRAINING_NO_PAST_TASKS', 'No past tasks'),
      ),
    );
  },
  play: async () => {
    await pressButton(() => text('library.training.train'))();
    await pressButton(() => text('library.training.start'))();
  },
});
