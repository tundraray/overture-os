import type { StepMessage } from '@overture-os/runtime';

import type { BaseAgent } from '../base-agent';
import type { NewHistoryEntry } from '../../session/history';
import { chatTurns, entriesOf, writeDelivered } from './deliver';

// DC-1, turn-context KD-2: in a chat every `user_message` of the user and every `retry` of a failed turn starts a
// new turn; nothing else resets the counter here. Only `ChatAgent` counts so: every other agent keeps its counter.
const message = (kind: string, payload: Record<string, unknown>): StepMessage =>
  ({ messageId: 'm1', kind, payload }) as StepMessage;

describe('the turn counter after delivery', () => {
  it.each<[string, StepMessage[], number]>([
    [
      'a chat resets on a user message',
      [message('user_message', { text: 'hi' })],
      0,
    ],
    ['a chat resets on a retry', [message('retry', {})], 0],
    ['a chat keeps the counter on an interrupt', [message('interrupt', {})], 3],
    // context-compaction KD-9: a compaction the user asked for starts no turn.
    ['a chat keeps the counter on a compact', [message('compact', {})], 3],
    ['a chat keeps the counter without messages', [], 3],
  ])('%s', (_name, messages, expected) => {
    expect(chatTurns(3, messages)).toBe(expected);
  });
});

// data-model design-runtime.md, KD-6, DC-44: a child's end becomes a `child_report` with the
// failure's text cut to 1 000 characters, except when this step closes the child's `task` call — the call's
// result already carries it, and a second report would tell the model twice — and except a question's end
// (KD-3): the tool step reads the answer, the model gets no report of it.
describe('the child reports of a step', () => {
  const FAILED = '00000000-0000-4000-8000-000000000001';
  const DONE = '00000000-0000-4000-8000-000000000002';
  const QUESTION = '00000000-0000-4000-8000-000000000003';
  const finished = (
    messageId: string,
    payload: Record<string, unknown>,
  ): StepMessage =>
    ({ messageId, kind: 'child_finished', payload }) as StepMessage;
  const messages = [
    finished('m1', {
      taskId: FAILED,
      status: 'failed',
      failure: { reason: 'model_error', message: 'y'.repeat(1_500) },
      durationMs: 7,
    }),
    finished('m2', {
      taskId: DONE,
      status: 'completed',
      result: { report: 'summary', document: null },
      durationMs: 9,
    }),
    finished('m3', {
      taskId: QUESTION,
      status: 'completed',
      result: { approve: true },
      durationMs: 5,
    }),
  ];
  // A question has no session; every agent child here has one.
  const deps = {
    sessions: {
      getMany: async (ids: readonly string[]) =>
        new Map(
          ids
            .filter((id) => id !== QUESTION)
            .map((id) => [id, { description: `about ${id}` }]),
        ),
    },
    messageRows: { toolCallCount: async () => 2 },
    tasks: {
      get: async (taskId: string) => ({
        taskId,
        type: taskId === QUESTION ? 'runtime.question' : 'agent',
      }),
    },
  } as unknown as Pick<BaseAgent, 'sessions' | 'messageRows' | 'tasks'>;
  const ctx = { taskId: 'parent', ownerId: 'owner', messages };

  it.each<[string, ReadonlySet<string>, unknown[]]>([
    [
      'every end is a report, a failure with its text cut',
      new Set(),
      [
        {
          kind: 'child_report',
          content: {
            agentId: FAILED,
            description: `about ${FAILED}`,
            status: 'failed',
            reason: 'model_error',
            message: 'y'.repeat(1_000),
            text: null,
            document: null,
            toolCalls: 2,
            durationMs: 7,
          },
        },
        {
          kind: 'child_report',
          content: {
            agentId: DONE,
            description: `about ${DONE}`,
            status: 'completed',
            reason: null,
            message: null,
            text: 'summary',
            document: null,
            toolCalls: 2,
            durationMs: 9,
          },
        },
      ],
    ],
    [
      'a child whose call the step closes gives no report',
      new Set([FAILED, DONE]),
      [],
    ],
  ])('%s', async (_name, closedChildren, expected) => {
    expect(await entriesOf(deps, ctx, closedChildren)).toEqual(expected);
  });
});

// A failed or lost step wrote none of its messages: the end of the task keeps them, or the user's text is lost. A
// failure the runtime wrote has no event of a step: without one the turn does not end and the next one inherits its
// repeat count.
describe('what the end of an agent writes into its history', () => {
  const sent = {
    messageId: 'm1',
    seq: 1,
    kind: 'user_message',
    payload: {
      text: 'leave production alone',
      tools: [],
      files: [],
      mentions: [],
    },
    revive: true,
    createdAt: new Date('2026-12-21T10:00:00.000Z'),
  };

  const report = {
    messageId: 'm2',
    kind: 'child_finished',
    payload: {
      taskId: '00000000-0000-4000-8000-000000000004',
      status: 'stopped',
      durationMs: 5,
    },
  } as StepMessage;
  const userEntry = {
    kind: 'user_message',
    content: {
      text: 'leave production alone',
      tools: [],
      schedule: null,
      sentAt: '2026-12-21T10:00:00.000Z',
      files: [],
      mentions: [],
    },
  };
  const failed = (reason: string) => ({
    kind: 'event',
    content: { event: 'failed', reason, model: null },
  });
  const childReport = expect.objectContaining({ kind: 'child_report' });

  it.each<{
    name: string;
    delivered: StepMessage[];
    reason?: string;
    task?: { type: string; input: unknown };
    expected: unknown[];
  }>([
    {
      name: 'a message of the user is written once, then the failure of the runtime',
      delivered: [sent],
      reason: 'step_timeout',
      expected: [userEntry, failed('step_timeout')],
    },
    {
      name: 'a runtime failure without messages still ends the turn',
      delivered: [],
      reason: 'recovery_exhausted',
      expected: [failed('recovery_exhausted')],
    },
    {
      name: "an agent's own failure gets no second event",
      delivered: [],
      reason: 'model_error',
      expected: [],
    },
    { name: 'an end without a failure', delivered: [], expected: [] },
    {
      name: "a training's conversation takes no report of its runs",
      delivered: [report, sent],
      task: { type: 'trainer', input: {} },
      expected: [userEntry],
    },
    {
      name: "a test run's conversation takes the reports",
      delivered: [report],
      task: { type: 'trainer', input: { testRun: true } },
      expected: [childReport],
    },
  ])('$name', async ({ delivered, reason, task, expected }) => {
    const written: NewHistoryEntry[] = [];
    const agent = {
      sessions: {
        getMany: async (ids: readonly string[]) =>
          new Map(ids.map((id) => [id, { description: 'run' }])),
      },
      messageRows: { toolCallCount: async () => 0 },
      tasks: { get: async () => task ?? { type: 'chat', input: {} } },
      history: {
        append: async (_taskId: string, entries: NewHistoryEntry[]) => {
          written.push(...entries);
          return [];
        },
      },
    } as unknown as Parameters<typeof writeDelivered>[0];

    await writeDelivered(agent, {
      taskId: 'a1',
      ownerId: 'owner',
      failure: reason === undefined ? null : { reason, message: 'failed' },
      delivered,
    });

    expect(written).toEqual(expected);
  });
});
