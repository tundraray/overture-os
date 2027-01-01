import preview from '#.storybook/preview';

import type { TestRunSummary } from '@overture-os/contracts';
import {
  agentNode,
  conversationView,
  fixtureId,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { chatOf, toolCall, turnOf } from '../testing/turns';

const TRAINER = fixtureId(41);

const round = (passed: number | null) => ({
  startCallId: 'c2',
  passed,
  total: passed === null ? null : 4,
  requested: false,
});

const RUN: TestRunSummary = {
  phase: 'working',
  status: 'running',
  capped: false,
  step: 'Run the four tests',
  agent: { id: fixtureId(7), name: 'Log review', deleted: false },
  rounds: [round(null)],
};

const view = (run: Partial<TestRunSummary>) =>
  conversationView({
    chat: chatOf({
      status: run.phase === 'ended' ? 'idle' : 'working',
    }),
    agents: [
      agentNode({
        agentId: TRAINER,
        description: 'Trainer of the log review',
        status: run.phase === 'ended' ? 'completed' : 'working',
      }),
    ],
    training: {
      agentId: fixtureId(7),
      trainingId: TRAINER,
      isRoot: false,
      testRun: true,
      run: { ...RUN, ...run },
      closedReason: null,
      agentName: 'Log review',
      round: null,
    },
    entries: turnOf(
      [
        [
          toolCall(
            'c1',
            'start_trainer',
            { description: 'Trainer of the log review' },
            { agentIds: [TRAINER] },
          ),
          {},
        ],
      ],
      { answer: 'The trainer builds the agent and tests it.' },
    ),
  });

const meta = preview.meta({
  title: 'Blocks/Chat cards/Test run card',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The test run of an agent the trainer builds, after the call that started the trainer. While it runs the line names the step; then it gives the last judged round. “Open” shows the one “Test” tab of the conversation.',
      },
    },
  },
  ...reads(view({})),
});

export const Running = meta.story();

export const FirstRoundJudged = meta.story({
  tags: ['!autodocs'],
  ...reads(view({ phase: 'ended', status: 'done', rounds: [round(3)] })),
});

export const Stopped = meta.story({
  tags: ['!autodocs'],
  ...reads(view({ phase: 'ended', status: 'stopped' })),
});

export const SpendingLimit = meta.story({
  tags: ['!autodocs'],
  ...reads(view({ phase: 'ended', status: 'stopped', capped: true })),
});
