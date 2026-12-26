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
  }),
  task('queued', 'root', { status: 'queued' }),
];

describe('ViewOperations.list', () => {
  // Catches: a query per agent in a conversation's tree; a mark of one agent shown on another.
  it('reads the agents of a conversation with one read of each kind', async () => {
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
      {} as never,
      {} as never,
    );

    const agents = await views.list('root', OWNER);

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
    expect(reads.sort()).toEqual(['interrupts', 'sessions', 'slots', 'tree']);
  });
});
