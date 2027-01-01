import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import type { ConversationTraining } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { RunTab } from '@ui/features/training/run-tab';
import { InConversation } from '../environments';
import { conversationHandlers } from '../handlers';
import { PanelTab } from '../testing/panel-tab';
import { pressButton, text } from '../testing/play';

import {
  AGENT,
  agentRecord,
  attempt,
  NOT_BETTER,
  runningTraining,
  TEST_RUN,
  testRunHandler,
  testRunView,
  TRAINING,
  trainingHandler,
  trainingView,
  workingTestRun,
} from './data';

const TRAINING_RUN: NonNullable<ConversationTraining> = {
  agentId: AGENT,
  trainingId: TRAINING,
  isRoot: true,
  testRun: false,
  run: null,
  closedReason: null,
  agentName: 'Log review',
  round: 1,
};

const TEST: NonNullable<ConversationTraining> = {
  ...TRAINING_RUN,
  trainingId: TEST_RUN,
  isRoot: false,
  testRun: true,
  round: null,
};

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Run tab',
  component: RunTab,
  args: { run: TRAINING_RUN, threadId: 't1' },
  render: (args) => (
    <InConversation threadId="t1">
      <PanelTab>
        <RunTab {...args} />
      </PanelTab>
    </InConversation>
  ),
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'The “Test” or “Training” tab of a conversation: one place for a run, with the line of when and from what, the summary with status, spend and course, and then what the run has to show.',
          '',
          '- The tab is read on open and again on every live change of its conversation. A failed re-read keeps what was read under a line with “Retry”.',
          '- Anyone but the person who started the run sees “Not found”.',
          '- A training shows one main button for the recommended attempt until an attempt is active. An ended training goes on by a message in its conversation, and the tab says so.',
          '- A test run can delete the agent it created and make each fix active.',
          '- After an activation or a delete removes the pressed button, focus goes to the heading of the activated attempt, or to the tab of the panel; a toast says what happened.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      ...conversationHandlers(conversationView()),
      trainingHandler(trainingView()),
      testRunHandler(testRunView()),
      agentRecord,
    );
  },
});

export const Training = meta.story();

export const TrainingRunning = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(trainingHandler(runningTraining()));
  },
});

export const TrainingActivated = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      trainingHandler(
        trainingView({
          activeVersion: 4,
          attempts: [
            attempt(1, {
              activatedAt: '2026-10-28T12:30:00.000Z',
              canActivate: false,
            }),
            NOT_BETTER,
          ],
        }),
      ),
    );
  },
});

export const TrainingFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      trainingHandler(
        trainingView({
          status: 'failed',
          failureReason: 'the model did not answer',
          roundEnd: null,
          payback: null,
          attempts: [],
          pool: [
            {
              number: 1,
              subject: 'Replay the past tasks',
              status: 'in_progress',
            },
          ],
        }),
      ),
    );
  },
});

export const Test = meta.story({
  tags: ['!autodocs'],
  args: { run: TEST },
});

export const TestRunning = meta.story({
  tags: ['!autodocs'],
  args: { run: TEST },
  beforeEach: ({ msw }) => {
    msw.use(testRunHandler(workingTestRun()));
  },
});

export const TestNothingToFix = meta.story({
  tags: ['!autodocs'],
  args: { run: TEST },
  beforeEach: ({ msw }) => {
    msw.use(
      testRunHandler(
        testRunView({
          fixSkipped: 'nothing_to_fix',
          fixExplanation: 'The failed test asks for data the logs do not hold.',
          rounds: testRunView().rounds.slice(0, 1),
        }),
      ),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library/:id/training/:trainingId', () =>
        delay('infinite'),
      ),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library/:id/training/:trainingId', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library/:id/training/:trainingId', () =>
        apiError(404, 'TRAINING_NOT_FOUND', 'Training not found'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: pressButton(() => text('library.attempt.detailsName', { number: 2 })),
});
