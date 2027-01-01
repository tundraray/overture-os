import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import type { TrainingView } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { RunTab } from '@ui/features/training/run-tab';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';
import { PanelTab } from '../testing/panel-tab';
import { pressButton, text } from '../testing/play';

import {
  agentRecord,
  conversationTraining,
  firstRunningTraining,
  firstTestCheck,
  runningTraining,
  stoppedTraining,
  testRunView,
  trainingHandler,
  trainingView,
} from './data';

/** The tab of what the server answers with; the rest of the conversation is the same. */
const shows = (view: TrainingView) => uses(trainingHandler(view));

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Run tab',
  component: RunTab,
  args: { training: conversationTraining(), threadId: 't1' },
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
          'The “Training” or “Test” tab of a conversation, for reading: the status and the spend, the running check, the checked versions on a chart, and the chosen version against the one it was compared with.',
          '',
          '- The tab has no actions: stopping a check or making a version active is a message to the trainer.',
          '- A column of the chart is a version of one check. A press on a column and the “Version” list choose the same version; the list is the way by keyboard, and the choice is announced.',
          '- A dashed line stands where the tasks change. The chart is hidden while there is one version.',
          '- The tab is read on open and again on every live change of its conversation. A failed re-read keeps what was read under a line with “Retry”.',
          '- Anyone but the person who started the run sees “Not found”.',
        ].join('\n'),
      },
    },
  },
  ...uses(
    ...conversationHandlers(conversationView()),
    trainingHandler(trainingView()),
    agentRecord,
  ),
});

export const Training = meta.story();

export const TrainingRunning = meta.story({
  tags: ['!autodocs'],
  ...shows(runningTraining()),
});

export const FirstCheckRunning = meta.story({
  tags: ['!autodocs'],
  ...shows(firstRunningTraining()),
});

export const CheckStopped = meta.story({
  tags: ['!autodocs'],
  ...shows(stoppedTraining()),
});

export const FailedWithoutChecks = meta.story({
  tags: ['!autodocs'],
  ...shows(
    trainingView({
      status: 'failed',
      failureReason: 'the model did not answer',
      checks: [],
    }),
  ),
});

export const Test = meta.story({
  tags: ['!autodocs'],
  ...shows(testRunView()),
});

export const TestOneVersion = meta.story({
  tags: ['!autodocs'],
  ...shows(firstTestCheck()),
});

export const TestAgentDeleted = meta.story({
  tags: ['!autodocs'],
  ...shows(testRunView({ agent: { ...testRunView().agent!, deleted: true } })),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/trainings/:trainingId', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/trainings/:trainingId', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/trainings/:trainingId', () =>
        apiError(404, 'TRAINING_NOT_FOUND', 'Training not found'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: pressButton(() =>
    text('library.check.detailsName', { kind: 'task', number: 1 }),
  ),
});
