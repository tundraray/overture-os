import {
  AGENTS_TOOL_CONFIRMATION,
  CODE_RUN_TASK_TYPE,
  type RunOrigin,
} from '@overture-os/contracts';
import {
  QUESTION_TASK_TYPE,
  RuntimeError,
  type Task,
} from '@overture-os/runtime';

import type { Session } from '../session/sessions';
import { AgentsError } from '../shared/errors';

import { ViewOperations } from './view-operations';

const OWNER = 'owner';

function task(
  taskId: string,
  rootId: string,
  fields: Partial<Task> = {},
): Task {
  return {
    taskId,
    rootId,
    type: 'agent',
    ownerId: OWNER,
    parentId: taskId === rootId ? null : rootId,
    status: 'completed',
    waitReason: null,
    failure: null,
    ...fields,
  } as Task;
}

/** The tasks of one conversation. */
const TASKS: readonly Task[] = [
  task('root', 'root'),
  task('interrupted', 'root', { status: 'running' }),
  task('asking', 'root', { status: 'waiting', waitReason: 'children' }),
  task('question', 'root', {
    type: QUESTION_TASK_TYPE,
    parentId: 'asking',
    status: 'waiting',
    waitReason: 'human',
    input: {
      kind: AGENTS_TOOL_CONFIRMATION,
      payload: {
        agentId: 'asking',
        callId: 'write',
        description: 'Save the report',
        tool: 'save',
        server: null,
        args: {},
        content: null,
      },
    },
  }),
  task('script', 'root', {
    type: CODE_RUN_TASK_TYPE,
    parentId: 'interrupted',
    status: 'running',
    finishedAt: null,
    input: {
      callId: 'compute',
      title: 'Count rows',
      script: null,
      startedAt: '2026-01-01T10:00:00Z',
    },
  }),
  task('queued', 'root', { status: 'queued' }),
];

describe('ViewOperations.historyTree', () => {
  it("reads one tree for agent states, all decisions and the selected agent's scripts", async () => {
    const reads: string[] = [];

    const read = <T>(name: string, answer: T): Promise<T> => {
      reads.push(name);
      return Promise.resolve(answer);
    };

    const views = new ViewOperations(
      {
        getMany: (ids: string[]) =>
          read(
            'sessions',
            new Map(
              ids.map((id) => [
                id,
                { parentId: null, interrupted: false } as Session,
              ]),
            ),
          ),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        listTree: () => read('tree', TASKS),
        waitingForSlot: () => read('slots', new Set(['queued'])),
      } as never,
      { withPending: () => read('interrupts', new Set(['interrupted'])) },
      { displays: () => Promise.resolve([{}]) },
      {} as never,
      {} as never,
    );

    const { agents, confirmations, scripts } = await views.historyTree({
      agentId: 'interrupted',
      rootId: 'root',
      ownerId: OWNER,
      installationId: null,
    });

    expect(
      agents.map(({ agentId, status, waitReason }) => [
        agentId,
        status,
        waitReason,
      ]),
    ).toEqual([
      ['root', 'completed', null],
      ['interrupted', 'interrupted', null],
      ['asking', 'awaiting_confirmation', null],
      ['queued', 'working', 'agent_limit'],
    ]);

    expect(confirmations).toMatchObject([
      { decisionId: 'question', agentId: 'asking', status: 'open' },
    ]);

    expect(scripts).toMatchObject([{ id: 'script', state: 'running' }]);
    expect(reads.sort()).toEqual(['interrupts', 'sessions', 'slots', 'tree']);
  });
});

const RUN = 'run';

const RUN_ORIGIN: RunOrigin = {
  recordId: '0b7c6a52-3f5e-4d6a-9a43-2f1e8c0d9b11',
  kind: 'deep_agent',
  version: 3,
  name: 'Demo research',
  author: null,
  builtinKey: null,
  subagent: null,
};

/** The operations over one agent; without a task the runtime finds none of the owner's. */
function runViews(found: Task | null, origin: RunOrigin | null) {
  return new ViewOperations(
    {
      get: async () => (origin === null ? undefined : ({ origin } as Session)),
    } as never,
    {
      taskText: async () =>
        JSON.stringify({
          question: 'Why did checkout errors rise on Monday?',
          boundaries: 'Last 7 days',
          result: 'A list of causes',
        }),
    } as never,
    {} as never,
    {} as never,
    {
      get: async () => {
        if (found === null) {
          throw new RuntimeError('TASK_NOT_FOUND', `Task ${RUN} not found`);
        }

        return found;
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('ViewOperations.run', () => {
  it('shows the record the run started from and its brief', async () => {
    const views = runViews(task(RUN, 'root'), RUN_ORIGIN);

    expect(await views.run(RUN, OWNER)).toEqual({
      origin: {
        recordId: '0b7c6a52-3f5e-4d6a-9a43-2f1e8c0d9b11',
        kind: 'deep_agent',
        version: 3,
        name: 'Demo research',
        author: null,
        builtinKey: null,
        subagent: null,
      },
      brief: {
        question: 'Why did checkout errors rise on Monday?',
        boundaries: 'Last 7 days',
        result: 'A list of causes',
      },
    });
  });

  // Isolation: another owner's agent answers as a missing one and as an agent that is not a deep agent's own run.
  it.each<[string, Task | null, RunOrigin | null]>([
    ["a missing or another owner's agent", null, RUN_ORIGIN],
    ['a task without a session', task(RUN, 'root'), null],
    ['the root of a conversation', task(RUN, RUN), RUN_ORIGIN],
    [
      'a subagent of a deep agent',
      task(RUN, 'root'),
      { ...RUN_ORIGIN, subagent: 'gather' },
    ],
    [
      'an agent of another kind',
      task(RUN, 'root'),
      { ...RUN_ORIGIN, kind: 'agent' },
    ],
  ])('refuses %s alike', async (_case, found, origin) => {
    const refusal = await runViews(found, origin)
      .run(RUN, OWNER)
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AgentsError);

    expect(refusal).toMatchObject({
      code: 'RUN_NOT_FOUND',
      message: 'Deep agent run run is not found',
    });
  });
});
