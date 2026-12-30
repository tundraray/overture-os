import { createLogger } from '@overture-os/common';
import type { StepContext, StepMessage, Task } from '@overture-os/runtime';

import type { SessionHistory } from '../agent/agent-state';
import type { StepRequest } from '../agent/step/step-request';
import type { HistoryEntry } from '../session/history-entries';
import type { Session } from '../session/sessions';

import { POOL_TASKS } from './pool';
import { Trainer } from './trainer';

const AT = new Date('2026-12-21T10:00:00.000Z');
const REPLAYS = ['replay-1', 'replay-2'];

const question: HistoryEntry = {
  seq: 2,
  kind: 'user_message',
  createdAt: AT,
  content: {
    text: 'How is it going?',
    tools: [],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
};
const answer: HistoryEntry = {
  seq: 3,
  kind: 'model_answer',
  createdAt: AT,
  content: {
    text: 'The replays are running.',
    toolCalls: [],
    generationId: 'g1',
    firstTokenAt: null,
  },
};

const failed: HistoryEntry = {
  seq: 4,
  kind: 'event',
  createdAt: AT,
  content: { event: 'failed', reason: 'step_failed', model: null },
};

const replayEnded = {
  messageId: 'm1',
  kind: 'child_finished',
  payload: { taskId: 'replay-1' },
} as StepMessage;
const retried = { messageId: 'm2', kind: 'retry', payload: {} } as StepMessage;

/** A training the user wrote to during its replays, in a step that a replay's end wakes unless told otherwise. */
async function stepOn(input: {
  readonly entries: HistoryEntry[];
  readonly running: readonly string[];
  readonly step: 'modelStep' | 'compactionStep';
  readonly message?: StepMessage;
}) {
  const modelCalled = new Error('the model is called');
  const trainer = Object.assign(new Trainer(), {
    startedInput: { prompt: 'Train', testRun: false },
    stepCompaction: { manual: false },
    trainingRows: {
      find: async () => ({
        id: 'training',
        round: 1,
        roundStartedAt: new Date(AT.getTime() - 1_000),
        roundEnds: [null],
        attempts: [],
        baseReplays: REPLAYS.map((replayId) => ({ replayId, excluded: null })),
      }),
    },
    sessionTaskRows: { list: async () => POOL_TASKS },
    history: { lastMessage: async () => question },
    tasks: {
      listTree: async () =>
        REPLAYS.map((taskId) => ({
          taskId,
          type: 'agent',
          parentId: 'training',
          status: input.running.includes(taskId) ? 'running' : 'completed',
        })) as Task[],
    },
    inbox: { listPending: async () => [] },
  }) as unknown as Trainer;
  // Both stages read the run's definition before their model call, and nothing before it.
  Object.defineProperty(trainer, 'definition', {
    get: () => {
      throw modelCalled;
    },
  });
  const ctx = {
    taskId: 'training',
    rootId: 'training',
    parentId: null,
    ownerId: 'owner',
    type: 'trainer',
    input: {},
    stepNo: 4,
    messages: [input.message ?? replayEnded],
    logger: createLogger({ sinks: [], minLevel: 'error' }),
  } as unknown as StepContext;
  const view: SessionHistory = { entries: input.entries, lastSeq: 3 };
  try {
    const result = await trainer[input.step](ctx, {} as Session, view, {
      delivered: [],
      state: {},
    } as unknown as StepRequest);
    return result.outcome === 'complete'
      ? { outcome: result.outcome, result: result.result }
      : { outcome: result.outcome };
  } catch (error) {
    if (error !== modelCalled) throw error;
    return 'model called';
  }
}

// Catches: a paid model call on a history that ends with the model's own answer, whose empty reply fails the training;
// a training that ends while its replays run; a question of the user left without an answer; and a retry that
// completes the training with the old answer.
describe('a replay ends after the user wrote to the training', () => {
  const completed = {
    outcome: 'complete',
    result: { report: 'The replays are running.', document: null },
  };

  it.each([
    {
      row: 'others run: the trainer waits',
      entries: [question, answer],
      running: ['replay-2'],
      step: 'modelStep' as const,
      expected: { outcome: 'wait' },
    },
    {
      row: 'it was the last: the training ends with the last answer',
      entries: [question, answer],
      running: [],
      step: 'modelStep' as const,
      expected: completed,
    },
    {
      row: 'the history is long: no summary is asked for',
      entries: [question, answer],
      running: [],
      step: 'compactionStep' as const,
      expected: completed,
    },
    {
      row: 'the question is not answered yet: the model answers',
      entries: [question],
      running: ['replay-2'],
      step: 'modelStep' as const,
      expected: 'model called',
    },
    {
      row: 'the user retries a failed step: the model is asked',
      entries: [question, answer, failed],
      running: [],
      step: 'modelStep' as const,
      message: retried,
      expected: 'model called',
    },
  ])('$row', async ({ expected, ...input }) => {
    expect(await stepOn(input)).toEqual(expected);
  });
});
