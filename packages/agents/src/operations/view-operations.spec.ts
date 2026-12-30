import {
  AGENTS_TOOL_CONFIRMATION,
  CODE_RUN_TASK_TYPE,
} from '@overture-os/contracts';
import { QUESTION_TASK_TYPE, type Task } from '@overture-os/runtime';

import type { Session } from '../session/sessions';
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
