import { silentLogger } from '@overture-os/common/testing';
import { ProcedureDefinitionSchema } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';
import type {
  StepContext,
  StepEffects,
  StepMessage,
} from '@overture-os/runtime';

import type { CallState } from '../../session/call-state';
import type { HistoryEntry } from '../../session/history-entries';
import type { AgentState } from '../base';

import { DeepAgent } from './deep-agent';

const OPERATION_CHILD = fixtureId(1);
const OTHER_CHILD = fixtureId(2);

const investigate = ProcedureDefinitionSchema.parse({
  name: 'investigate',
  description: 'Investigate the logs',
  inputs: [{ name: 'customer', description: 'Customer', type: 'string' }],
  operations: [
    {
      id: 'analyze',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Explain the failures',
      inputs: [
        { name: 'customer', from: { kind: 'input', field: 'customer' } },
      ],
      outputs: [{ name: 'cause', description: 'Cause', type: 'string' }],
    },
  ],
  completion: {
    outputs: [
      {
        name: 'cause',
        from: { kind: 'operation', operationId: 'analyze', field: 'cause' },
      },
    ],
    evidence: [{ operationId: 'analyze', kind: 'operation_result' }],
  },
});

/** What the steps of the agent wrote. */
interface Written {
  readonly closed: { callId: string; outcome: string }[];
  readonly entries: { kind: string }[];
}

function deepAgent(written: Written = { closed: [], entries: [] }): DeepAgent {
  return Object.assign(Object.create(DeepAgent.prototype), {
    launch: {
      run: {
        version: {
          kind: 'deep_agent',
          content: {
            subagents: [],
            procedures: [investigate, { ...investigate, name: 'compare' }],
            scripts: [],
            servers: [],
            model: null,
            maxTurns: 5,
          },
        },
        subagent: null,
      },
      caller: { agentId: 'a1', depth: 0 },
    },
    messageRows: {
      singleTaskRuns: async () => [],
      toolCallCount: async () => 0,
    },
    runtimeTools: { maxDepth: 4 },
    promptBlocks: {
      toolResultSettings: async () => ({
        storeFromChars: 1000,
        previewChars: 100,
      }),
    },
    sessions: {
      getMany: async (ids: readonly string[]) =>
        new Map(
          ids.map((id) => [id, { description: id, startCallId: 'start' }]),
        ),
    },
    maskSecrets: (text: string) => text,
    callRecords: {
      close: async (
        _caller: unknown,
        { callId }: CallState,
        { outcome }: { outcome: string },
      ) => {
        written.closed.push({ callId, outcome });
      },
    },
    history: {
      append: async (_id: string, entries: readonly { kind: string }[]) => {
        written.entries.push(...entries);
      },
    },
  }) as DeepAgent;
}

const call = (callId: string, rest: Partial<CallState> = {}): CallState => ({
  callId,
  origin: { kind: 'model' },
  answerSeq: 1,
  tool: 'task',
  server: null,
  args: {},
  state: 'requested',
  sentAt: null,
  delegation: null,
  result: null,
  ...rest,
});

const PROCEDURE = call('investigate', { tool: 'procedure__investigate' });
const SECOND_PROCEDURE = call('compare', { tool: 'procedure__compare' });
const ORDINARY = call('read', { tool: 'read_page' });

const OPERATION = call('analyze', {
  origin: {
    kind: 'procedure',
    procedureCallId: PROCEDURE.callId,
    operationId: 'analyze',
  },
});

const SENT_OPERATION: CallState = {
  ...OPERATION,
  state: 'sending',
  delegation: { taskIds: [OPERATION_CHILD] },
};

const childEnd = (taskId: string): StepMessage => ({
  messageId: `end of ${taskId}`,
  seq: 1,
  kind: 'child_finished',
  payload: {
    taskId,
    status: 'completed',
    result: { report: '{"cause":"a timeout"}', document: null },
    durationMs: 1,
  },
  createdAt: new Date('2027-01-01T10:00:00.000Z'),
});

const USER_MESSAGE: StepMessage = {
  messageId: 'words',
  seq: 2,
  kind: 'user_message',
  payload: {
    text: 'and the prices',
    tools: [],
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
  createdAt: new Date('2027-01-01T10:00:00.000Z'),
};

const contextOf = (messages: readonly StepMessage[]) =>
  ({
    taskId: 'a1',
    rootId: 'a1',
    ownerId: 'owner',
    messages,
    signal: new AbortController().signal,
    logger: silentLogger,
  }) as unknown as StepContext;

const entry = (kind: HistoryEntry['kind']) =>
  ({ seq: 1, kind, content: { text: '' } }) as unknown as HistoryEntry;

const stateOf = (
  calls: readonly CallState[],
  entries: readonly HistoryEntry[] = [],
) => ({ entries, calls }) as unknown as AgentState;

// Catches: a message that came while the agent started its subagents left unread until the last of them ends; a model
// call paid for with nothing new to read; a procedure asleep beside them.
describe('what a deep agent does once its subagents are started', () => {
  const TASK = call('t1');
  const ANSWERED = [entry('user_message'), entry('model_answer')];

  it.each<
    [string, CallState, CallState[], HistoryEntry[], StepMessage[], string]
  >([
    ['waits for them', TASK, [TASK], ANSWERED, [], 'wait'],
    [
      'goes on to a message this step delivers',
      TASK,
      [TASK],
      ANSWERED,
      [USER_MESSAGE],
      'continue',
    ],
    [
      'goes on to a message written since its answer',
      TASK,
      [TASK],
      [...ANSWERED, entry('user_message')],
      [],
      'continue',
    ],
    [
      'goes on with a procedure of the same answer',
      TASK,
      [TASK, PROCEDURE],
      ANSWERED,
      [],
      'continue',
    ],
    [
      'waits for the subagent of an operation',
      OPERATION,
      [PROCEDURE, OPERATION],
      ANSWERED,
      [],
      'wait',
    ],
  ])('%s', async (_, started, calls, entries, messages, outcome) => {
    const agent = deepAgent();

    const delegation = await agent.delegate({
      ctx: contextOf(messages),
      caller: agent.caller,
      state: stateOf(calls, entries),
      calls: [
        {
          call: started,
          args: { subagentType: 'general-purpose', description: 'Look' },
        },
      ],
      loggedArgs: () => ({}),
    });

    expect(delegation).toMatchObject({ accepted: 1, outcome });
  });
});

// Catches: a user's message unanswered until a procedure ends, an operation run twice, two procedures mixed.
describe('the open calls a step of a deep agent runs', () => {
  it.each<[string, CallState[], StepMessage[], CallState[]]>([
    [
      "nothing while an operation's subagent works",
      [PROCEDURE, SENT_OPERATION],
      [],
      [],
    ],
    [
      'the calls of an answer given meanwhile',
      [PROCEDURE, SENT_OPERATION, ORDINARY],
      [USER_MESSAGE],
      [ORDINARY],
    ],
    [
      'the operation first once its subagent has ended',
      [PROCEDURE, SENT_OPERATION, ORDINARY],
      [USER_MESSAGE, childEnd(OPERATION_CHILD)],
      [SENT_OPERATION],
    ],
    [
      'not the operation at the end of another subagent',
      [PROCEDURE, SENT_OPERATION],
      [childEnd(OTHER_CHILD)],
      [],
    ],
    [
      'the procedure that has begun before the other one',
      [SECOND_PROCEDURE, PROCEDURE, OPERATION],
      [],
      [PROCEDURE],
    ],
    [
      'one of two procedures at a time',
      [PROCEDURE, SECOND_PROCEDURE],
      [],
      [PROCEDURE],
    ],
  ])('%s', (_, open, messages, expected) => {
    expect(
      deepAgent().callsToRun(contextOf(messages), stateOf(open), open),
    ).toEqual(expected);
  });
});

// Catches: the answer of an operation's subagent told twice, or what came with it lost.
it("an operation takes its subagent's answer, and the other messages of the step are kept", async () => {
  const written: Written = { closed: [], entries: [] };

  const step = await deepAgent(written).toolStep(
    contextOf([childEnd(OTHER_CHILD), childEnd(OPERATION_CHILD), USER_MESSAGE]),
    stateOf([PROCEDURE, SENT_OPERATION]),
    [SENT_OPERATION],
    { tools: [], connectable: [] },
  );

  await step.commit?.({} as StepEffects);

  expect(step.outcome).toBe('continue');
  expect(written.closed).toEqual([{ callId: 'analyze', outcome: 'success' }]);

  expect(written.entries).toEqual([
    expect.objectContaining({
      kind: 'child_report',
      content: expect.objectContaining({ agentId: OTHER_CHILD }),
    }),
    expect.objectContaining({ kind: 'user_message' }),
  ]);
});
