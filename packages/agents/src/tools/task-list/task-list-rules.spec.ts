import type { SessionTask } from '@overture-os/db';

import {
  decideTaskChange,
  type TaskChange,
  type TaskChangeCall,
  type TaskListState,
  type TaskRefusal,
  type TaskUpdateArgs,
} from './task-list-rules';

// design-task-list.md UC-1: DC-1, DC-2, KD-1, KD-3, Contract. A new task takes the number after the last one given
// and never reuses one; one field given is one field changed; `deleted` takes the task out; an unknown number is
// refused with the field and the rule.

function task(
  number: number,
  status: SessionTask['status'],
  extra: Partial<SessionTask> = {},
): SessionTask {
  return {
    number,
    subject: `Task ${number}`,
    description: `Description ${number}`,
    progressLabel: null,
    status,
    ...extra,
  };
}

/** Task 1 completed, 2 in progress, 3 pending; task 4 was deleted, so the counter is at 4. */
const LIST: TaskListState = {
  tasks: [task(1, 'completed'), task(2, 'in_progress'), task(3, 'pending')],
  lastNumber: 4,
};

function update(args: TaskUpdateArgs): TaskChangeCall {
  return { tool: 'update', args };
}

describe('task list rules', () => {
  it.each<[string, TaskListState, TaskChangeCall, TaskChange | TaskRefusal]>([
    [
      'the first task is number 1, pending',
      { tasks: [], lastNumber: 0 },
      {
        tool: 'create',
        args: {
          subject: 'Collect logs',
          description: 'For the week',
          progressLabel: 'Collecting logs',
        },
      },
      {
        kind: 'change',
        written: [
          task(1, 'pending', {
            subject: 'Collect logs',
            description: 'For the week',
            progressLabel: 'Collecting logs',
          }),
        ],
        deleted: [],
        lastNumber: 1,
        text: 'Task 1 created: Collect logs',
        event: {
          action: 'created',
          number: 1,
          statusBefore: null,
          statusAfter: 'pending',
          fields: [],
        },
      },
    ],
    [
      "a deleted task's number is not given again (DC-1)",
      LIST,
      {
        tool: 'create',
        args: { subject: 'Task 5', description: 'Description 5' },
      },
      {
        kind: 'change',
        written: [task(5, 'pending')],
        deleted: [],
        lastNumber: 5,
        text: 'Task 5 created: Task 5',
        event: {
          action: 'created',
          number: 5,
          statusBefore: null,
          statusAfter: 'pending',
          fields: [],
        },
      },
    ],
    [
      'an unknown task is refused (DC-2)',
      LIST,
      update({ taskId: 7, status: 'completed' }),
      {
        kind: 'refused',
        field: 'taskId',
        rule: 'unknown_task',
        text: 'taskId: there is no task 7 in your list.',
      },
    ],
    [
      'only the fields given change',
      LIST,
      update({ taskId: 3, status: 'in_progress', progressLabel: 'Doing 3' }),
      {
        kind: 'change',
        written: [task(3, 'in_progress', { progressLabel: 'Doing 3' })],
        deleted: [],
        lastNumber: 4,
        text: 'Task 3 updated: status pending → in_progress; progressLabel',
        event: {
          action: 'updated',
          number: 3,
          statusBefore: 'pending',
          statusAfter: 'in_progress',
          fields: ['progressLabel'],
        },
      },
    ],
    [
      'deleting takes the task out and ignores the other fields; the counter stays',
      LIST,
      update({ taskId: 2, status: 'deleted', subject: 'new subject' }),
      {
        kind: 'change',
        written: [],
        deleted: [2],
        lastNumber: 4,
        text: 'Task 2 deleted',
        event: {
          action: 'deleted',
          number: 2,
          statusBefore: 'in_progress',
          statusAfter: null,
          fields: [],
        },
      },
    ],
  ])('%s', (_, state, call, expected) => {
    expect(decideTaskChange(state, call)).toStrictEqual(expected);
  });
});
