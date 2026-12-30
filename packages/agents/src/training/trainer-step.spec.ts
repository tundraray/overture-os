import { createLogger } from '@overture-os/common';
import type { TrainingRow } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import type { HistoryEntry } from '../session/history-entries';

import { POOL_TASKS } from './pool';
import type { Trainer } from './trainer';
import { lastAnswerText, runTrainerStep } from './trainer-step';

const AT = new Date('2026-01-01T00:00:00.000Z');
const answer = (seq: number, text: string, closes = false): HistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt: AT,
  content: {
    text,
    toolCalls: closes
      ? [{ callId: `c${seq}`, tool: 'task_update', server: null, args: {} }]
      : [],
    generationId: 'generation-1',
    firstTokenAt: null,
  },
});

// design-training.md, Flow 2: the explanation of a training without a version is the trainer's report.
// Catches: an empty report (and the training tab's bare "nothing to improve") when the closing answer holds only the call.
describe('lastAnswerText', () => {
  it.each([
    [
      'the closing answer has text -> its text',
      [answer(1, 'Findings'), answer(2, 'Nothing to improve', true)],
      'Nothing to improve',
    ],
    [
      'the closing answer holds only the call -> the answer before it',
      [answer(1, 'Nothing to improve'), answer(2, '', true)],
      'Nothing to improve',
    ],
    ['no answer has text -> empty', [answer(1, '', true)], ''],
  ] as const)('%s', (_, entries, text) => {
    expect(lastAnswerText({ entries, lastSeq: entries.length })).toBe(text);
  });
});

// A replay is a paid run: with too few tasks left for a check none of them can lead to an attempt.
describe('the base replays of a round', () => {
  it.each([
    ['two of three past tasks are left: the round ends', 3, 'complete'],
    ['three of four past tasks are left: they start', 4, 'wait'],
  ])('%s', async (_name, tasks, outcome) => {
    const trainer = {
      sessionTaskRows: { list: async () => POOL_TASKS },
      sessions: {
        getMany: async () => new Map(),
        get: async () => ({ name: 'past', description: '', model: 'm' }),
      },
      conversationRows: {
        pastTasks: async (
          _agentId: string,
          { conversationId }: { conversationId: string },
        ) => (conversationId === 'past-0' ? [] : [{ id: conversationId }]),
      },
      history: { taskText: async () => 'task' },
      startDeps: {
        library: { version: async () => ({ content: { model: 'm' } }) },
        access: { model: async () => ({ kind: 'allowed' }) },
        providers: { readyConnection: async () => ({ kind: 'ready' }) },
      },
      tasks: { listTree: async () => [] },
      modelCallRows: { sumTasks: async () => '0' },
      settingsRows: {
        read: async () => ({
          value: {
            memoryIndexTokens: 2000,
            trainingCapUsd: 1,
            nightlyReview: false,
            trainingAttempts: 3,
            trainingPastTasks: 4,
            qualityThreshold: 2,
            qualityDrop: 0.5,
          },
        }),
      },
      agentRows: {
        trainingVersions: async () => [],
        findVersion: async () => ({ number: 1 }),
      },
    } as unknown as Trainer;
    const ctx = {
      taskId: 'training',
      rootId: 'training',
      ownerId: 'owner',
      type: 'trainer',
      input: {},
      messages: [],
      logger: createLogger({ sinks: [], minLevel: 'error' }),
    } as unknown as StepContext;
    const row = {
      id: 'training',
      agentId: 'agent',
      baseVersionId: 'base',
      round: 1,
      capUsd: 1,
      attempts: [],
      roundEnds: [],
      baseReplays: Array.from({ length: tasks }, (_, index) => ({
        pastConversationId: `past-${index}`,
        replayId: null,
        excluded: null,
      })),
    } as unknown as TrainingRow;

    const result = await runTrainerStep(trainer, ctx, row, undefined);

    expect(result.outcome).toBe(outcome);
  });
});
