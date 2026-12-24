import { createLogger } from '@overture-os/common';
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

/** Two conversations of the owner; `gone` was deleted meanwhile, so its tasks are not read. */
const TASKS: readonly Task[] = [
  task('first', 'first'),
  task('second', 'second'),
  task('interrupted', 'first', { status: 'running' }),
  task('asking', 'second', { status: 'waiting', waitReason: 'children' }),
  task('question', 'second', {
    type: QUESTION_TASK_TYPE,
    parentId: 'asking',
    status: 'waiting',
    waitReason: 'human',
  }),
  task('queued', 'second', { status: 'queued' }),
];

describe('ViewOperations.listTrees', () => {
  // Catches: a query per conversation or per agent in the owner's list of agents; a mark of one agent shown on another.
  it('reads the agents of several conversations with one read of each kind', async () => {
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
        listTrees: (rootIds: string[]) =>
          read(
            'trees',
            TASKS.filter(({ rootId }) => rootIds.includes(rootId)),
          ),
        waitingForSlot: () => read('slots', new Set(['queued'])),
      } as never,
      { withPending: () => read('interrupts', new Set(['interrupted'])) },
      {} as never,
      {} as never,
      createLogger({ sinks: [], minLevel: 'error' }),
    );

    const trees = await views.listTrees(['first', 'second', 'gone'], OWNER);

    expect(
      [...trees].map(([rootId, agents]) => [
        rootId,
        agents.map(({ agentId, status, waitReason }) => [
          agentId,
          status,
          waitReason,
        ]),
      ]),
    ).toEqual([
      [
        'first',
        [
          ['first', 'completed', null],
          ['interrupted', 'interrupted', null],
        ],
      ],
      [
        'second',
        [
          ['second', 'completed', null],
          ['asking', 'awaiting_confirmation', null],
          ['queued', 'working', 'agent_limit'],
        ],
      ],
    ]);
    expect(reads.sort()).toEqual(['interrupts', 'sessions', 'slots', 'trees']);
  });
});
