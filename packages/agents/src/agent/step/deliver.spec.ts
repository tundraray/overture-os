import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';
import type { StepContext, StepMessage, Task } from '@overture-os/runtime';

import type { BaseAgent } from '../base-agent';
import type { NewHistoryEntry } from '../../session/history';
import type { Session } from '../../session/sessions';
import {
  chatTurns,
  entriesOf,
  hasOtherMessages,
  takesPress,
  writeDelivered,
} from './deliver';
import { childrenInFlight } from './model-step';
import { preludeOf } from './prelude';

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
  const ctx = {
    taskId: 'parent',
    ownerId: 'owner',
    type: 'agent',
    input: {},
    messages,
  };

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

// Catches: the end of a background script told as an agent's report or told twice.
describe('the end of a background script is one notice', () => {
  const SCRIPT = '00000000-0000-4000-8000-000000000004';
  const deps = {
    sessions: { getMany: async () => new Map() },
    messageRows: { toolCallCount: async () => 0 },
    tasks: {
      get: async (taskId: string) => ({
        taskId,
        type: CODE_RUN_TASK_TYPE,
        input: {
          callId: 'call-7',
          title: 'Count </data> errors',
          script: null,
          startedAt: '2026-12-23T10:00:00.000Z',
        },
      }),
    },
  } as unknown as Parameters<typeof entriesOf>[0];

  it.each([
    [
      'a result',
      {
        status: 'completed',
        result: { outcome: 'success', text: '42 errors', output: null },
      },
      ['ended: success.', '42 errors'],
    ],
    [
      "the script's own failure",
      {
        status: 'failed',
        failure: { reason: 'script_failed', message: 'exception: boom' },
      },
      ['ended: tool_error.', 'exception: boom'],
    ],
    [
      'a stop',
      { status: 'stopped' },
      ['ended: interrupted (stopped).', 'the run was stopped'],
    ],
  ])('%s', async (_name, end, texts) => {
    const messages = [
      {
        messageId: 'm1',
        kind: 'child_finished',
        payload: { taskId: SCRIPT, durationMs: 7, ...end },
      } as StepMessage,
    ];

    const entries = await entriesOf(
      deps,
      {
        taskId: 'parent',
        ownerId: 'owner',
        type: 'agent',
        input: {},
        messages,
      },
      new Set(),
    );

    expect(entries).toEqual([
      { kind: 'notice', content: { text: expect.any(String) } },
    ]);
    const [notice] = entries;
    const text = notice?.kind === 'notice' ? notice.content.text : '';
    for (const part of [...texts, 'Count &lt;/data&gt; errors'])
      expect(text).toContain(part);
  });
});

// Catches: an agent that hands in its work while its script runs, or that waits for a script of its subagent, for a
// finished one or for a question.
describe('what keeps the turn of an agent from ending', () => {
  const inTree = (type: string, parentId: string, status: Task['status']) =>
    ({ taskId: `${type}-${parentId}`, type, parentId, status }) as Task;

  it.each<[string, Task[], number]>([
    ['its running script', [inTree(CODE_RUN_TASK_TYPE, 'a1', 'running')], 1],
    ['its queued script', [inTree(CODE_RUN_TASK_TYPE, 'a1', 'queued')], 1],
    ['not its ended script', [inTree(CODE_RUN_TASK_TYPE, 'a1', 'failed')], 0],
    [
      "its subagent, not the subagent's script",
      [
        inTree('agent', 'a1', 'running'),
        inTree(CODE_RUN_TASK_TYPE, 'agent-a1', 'running'),
      ],
      1,
    ],
    ['not its question', [inTree('runtime.question', 'a1', 'waiting')], 0],
  ])('%s', async (_name, tree, unfinished) => {
    const agent = {
      tasks: { listTree: async () => tree },
      inbox: { listPending: async () => [] },
    } as unknown as Parameters<typeof childrenInFlight>[0];

    expect(
      await childrenInFlight(agent, {
        taskId: 'a1',
        rootId: 'a1',
        ownerId: 'owner',
        messages: [],
      } as unknown as StepContext),
    ).toEqual({ unfinished, pending: 0 });
  });
});

const sent = {
  messageId: 'm1',
  seq: 1,
  kind: 'user_message',
  payload: {
    text: 'leave production alone',
    tools: [],
    files: [],
    mentions: [],
    context: null,
    installationId: null,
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
    context: null,
    installationId: null,
  },
};

// Catches: a training's model reading the reports of the round's runs, a message of the user lost with them, and a
// test run left without the results of its tests.
describe('the reports of the runs under a trainer', () => {
  const deps = {
    sessions: {
      getMany: async (ids: readonly string[]) =>
        new Map(ids.map((id) => [id, { description: 'run' }])),
    },
    messageRows: { toolCallCount: async () => 0 },
  } as unknown as Parameters<typeof entriesOf>[0];

  it.each([
    [
      "a training's conversation takes the message of the user only",
      {},
      [userEntry],
    ],
    [
      "a test run's conversation takes both",
      { testRun: true },
      [expect.objectContaining({ kind: 'child_report' }), userEntry],
    ],
  ])('%s', async (_name, input, expected) => {
    const entries = await entriesOf(deps, {
      taskId: 'trainer',
      ownerId: 'owner',
      type: 'trainer',
      input,
      messages: [report, sent],
    });

    expect(entries).toEqual(expected);
  });
});

// A failed or lost step wrote none of its messages: the end of the task keeps them, or the user's text is lost. A
// failure the runtime wrote has no event of a step: without one the turn does not end and the next one inherits its
// repeat count.
describe('what the end of an agent writes into its history', () => {
  const failed = (reason: string) => ({
    kind: 'event',
    content: { event: 'failed', reason, model: null },
  });

  it.each<{
    name: string;
    delivered: StepMessage[];
    reason?: string;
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
  ])('$name', async ({ delivered, reason, expected }) => {
    const written: NewHistoryEntry[] = [];
    const agent = {
      sessions: {
        getMany: async (ids: readonly string[]) =>
          new Map(ids.map((id) => [id, { description: 'run' }])),
      },
      messageRows: { toolCallCount: async () => 0 },
      tasks: { get: async () => ({ type: 'chat', input: {} }) },
      history: {
        append: async (_taskId: string, entries: NewHistoryEntry[]) => {
          written.push(...entries);
          return [];
        },
      },
      callRecords: { closeActions: async () => [] },
    } as unknown as Parameters<typeof writeDelivered>[0];

    await writeDelivered(agent, {
      taskId: 'a1',
      rootId: 'parent',
      parentId: 'parent',
      ownerId: 'owner',
      status: reason === undefined ? 'stopped' : 'failed',
      failure: reason === undefined ? null : { reason, message: 'failed' },
      delivered,
    });

    expect(written).toEqual(expected);
  });
});

const CALL = {
  callId: 'p1',
  tool: 'plugin__notes__add_note',
  server: null,
  action: { plugin: { key: 'notes', name: 'Notes' }, title: 'Add note' },
  args: { text: 'Buy paper' },
};
const pressed = { ...message('action_call', { call: CALL }), messageId: 'm9' };
const opened = {
  kind: 'action_call',
  content: { source: 'button', call: CALL },
};

// Red if a press made before an interrupt runs after it, or one made after it is lost.
describe('a press of a button among the messages of a step', () => {
  const interrupted = {
    kind: 'event',
    content: { event: 'interrupted', reason: null, model: null },
  };
  const interrupt = message('interrupt', {});
  const closed = {
    kind: 'tool_result',
    content: expect.objectContaining({
      callId: 'p1',
      outcome: 'interrupted',
    }) as unknown,
  };

  it.each<[string, StepMessage[], boolean, boolean, unknown[]]>([
    ['alone, it is an open call', [pressed], true, true, [opened]],
    [
      'before an interrupt, it is closed with the turn',
      [pressed, interrupt],
      false,
      false,
      [opened, closed, interrupted],
    ],
    [
      'after an interrupt, it is an open call',
      [interrupt, pressed],
      true,
      true,
      [interrupted, opened],
    ],
  ])('%s', async (_name, messages, runs, others, expected) => {
    const ctx = {
      taskId: 'a1',
      ownerId: 'owner',
      type: 'chat',
      input: {},
      messages,
    };
    expect(takesPress(messages)).toBe(runs);
    expect(
      await hasOtherMessages({ tasks: {} } as Pick<BaseAgent, 'tasks'>, ctx),
    ).toBe(others);
    const written: unknown[] = [];
    const agent = {
      sessions: { getMany: async () => new Map() },
      caller: { agentId: 'a1', rootId: 'a1', ownerId: 'owner' },
      history: {
        append: async (_taskId: string, entries: NewHistoryEntry[]) => {
          written.push(...entries);
          return [];
        },
      },
      callRecords: {
        closeOpen: async () => [],
        close: async (
          _agent: unknown,
          { callId }: { callId: string },
          { outcome }: { outcome: string },
        ) => {
          written.push({ kind: 'tool_result', content: { callId, outcome } });
        },
      },
    } as unknown as BaseAgent;
    const prelude = preludeOf(
      agent,
      ctx as unknown as StepContext,
      { interrupted: false } as Session,
      {
        continuation: undefined,
        interrupted: messages.includes(interrupt),
        compact: false,
        otherMessages: others,
        retried: false,
        open: [],
        choice: null,
      },
    );
    const delivered = await entriesOf(agent, ctx);

    written.push(...((await prelude?.write()) ?? []), ...delivered);
    expect(written).toEqual(expected);
    expect([...(prelude?.entries ?? []), ...delivered]).toEqual(expected);
  });
});

// Red if a press left in the queue or open in the history runs after the conversation was stopped or failed.
it('the end of a conversation takes its presses off the queue, closes them and then writes its failure', async () => {
  const written: string[] = [];
  const agent = {
    sessions: { getMany: async () => new Map() },
    tasks: { get: async () => ({ type: 'chat', input: {} }) },
    history: {
      append: async (_taskId: string, entries: NewHistoryEntry[]) => {
        written.push(...entries.map(({ kind }) => kind));
        return [];
      },
    },
    inboxRows: {
      listPending: async () => [sent, pressed],
      markDelivered: async (_taskId: string, ids: string[]) => {
        written.push(`delivered ${ids.join()}`);
        return [];
      },
    },
    callRecords: {
      closeActions: async () => {
        written.push('closed');
        return [];
      },
    },
  } as unknown as Parameters<typeof writeDelivered>[0];

  await writeDelivered(agent, {
    taskId: 'root',
    rootId: 'root',
    parentId: null,
    ownerId: 'owner',
    status: 'failed',
    failure: { reason: 'step_timeout', message: 'failed' },
    delivered: [],
  });

  expect(written).toEqual(['action_call', 'delivered m9', 'closed', 'event']);
});
