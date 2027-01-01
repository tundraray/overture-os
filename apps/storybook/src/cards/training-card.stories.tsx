import preview from '#.storybook/preview';

import type { ConversationTraining } from '@overture-os/contracts';
import { agentNode, conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { chatOf, toolCall, turnOf } from '../testing/turns';
import { checkSummary, conversationTraining, TEST_RUN } from '../training/data';

type Training = NonNullable<ConversationTraining>;
type Check = Training['checks'][number];

const CALL = 'c1';

const RUNNING: Partial<Check> = {
  status: 'running',
  progress: { runsEnded: 7, runs: 15, tasksAssessed: 2, tasks: 5 },
};

const FIRST_TESTS: Partial<Check> = {
  versions: [1],
  compareWith: null,
  results: [{ version: 1, passed: 2, total: 5 }],
};

/** The trainer's own conversation after it asked for a check. */
const training = (check: Partial<Check> = {}) =>
  conversationView({
    thread: { ...conversationView().thread, id: 't1' },
    training: conversationTraining({ checks: [checkSummary(CALL, check)] }),
    entries: turnOf([[toolCall(CALL, 'check_versions', {}), {}]], {
      answer: 'The check is done.',
    }),
  });

/** The chat that started the trainer of a new agent. */
const testRun = (overrides: Partial<Training> = {}) =>
  conversationView({
    chat: chatOf({ status: 'working' }),
    agents: [
      agentNode({ agentId: TEST_RUN, description: 'Trainer of Log review' }),
    ],
    training: conversationTraining({
      trainingId: TEST_RUN,
      isRoot: false,
      testRun: true,
      checks: [checkSummary('c9', FIRST_TESTS)],
      ...overrides,
    }),
    entries: turnOf(
      [
        [
          toolCall(
            CALL,
            'start_trainer',
            { description: 'Trainer of Log review' },
            { agentIds: [TEST_RUN] },
          ),
          {},
        ],
      ],
      { answer: 'The trainer builds the agent and tests it.' },
    ),
  });

const meta = preview.meta({
  title: 'Blocks/Chat cards/Training card',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A check of versions after the call that started it: its progress, then what was compared. In the chat that asked for a new agent one card follows the whole test run: what the trainer does now, then the tests its latest version passed. “Open” shows the conversation’s one “Training” or “Test” tab.',
      },
    },
  },
  ...reads(training()),
});

export const Check = meta.story();

export const CheckRunning = meta.story({
  tags: ['!autodocs'],
  ...reads(training(RUNNING)),
});

export const CheckStopped = meta.story({
  tags: ['!autodocs'],
  ...reads(training({ ...RUNNING, status: 'stopped' })),
});

export const TestRunWorking = meta.story({
  tags: ['!autodocs'],
  ...reads(testRun({ status: 'running' })),
});

export const TestRunChecking = meta.story({
  tags: ['!autodocs'],
  ...reads(
    testRun({
      status: 'running',
      checks: [checkSummary('c9', { ...FIRST_TESTS, ...RUNNING, results: [] })],
    }),
  ),
});

export const TestRunPassed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    testRun({
      checks: [
        checkSummary('c9', {
          versions: [2],
          compareWith: 1,
          results: [
            { version: 2, passed: 4, total: 5 },
            { version: 1, passed: 2, total: 5 },
          ],
        }),
      ],
    }),
  ),
});

export const TestRunStopped = meta.story({
  tags: ['!autodocs'],
  ...reads(
    testRun({
      status: 'stopped',
      checks: [
        checkSummary('c9', {
          ...FIRST_TESTS,
          ...RUNNING,
          status: 'stopped',
          results: [],
        }),
      ],
    }),
  ),
});
