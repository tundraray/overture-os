import { describe, expect, it } from 'vitest';

import { taskText, type TaskTextInput } from './task-text';

const PLAIN: TaskTextInput = {
  language: 'en',
  title: 'Weekend alerts',
  description: 'Production first',
  status: 'todo',
  priority: 'none',
  dueDate: null,
  labels: [],
  parent: null,
  subtasks: [],
  comments: [],
};

// tracker-extras KD-5, AC-05.1 – AC-05.3: the priority, the due date, the labels, the parent and the subtasks lines of
// the task's text — each only when it has a value.
describe('taskText: the tracker-extras lines', () => {
  it.each<{ name: string; input: TaskTextInput; expected: string[] }>([
    {
      name: 'no priority, due date, labels, parent or subtasks — none of their lines',
      input: PLAIN,
      expected: [
        'Task from the tracker',
        'Title: Weekend alerts',
        'Description:',
        'Production first',
        'Status: todo',
      ],
    },
    {
      name: 'every field set — its line, labels and subtasks in their order',
      input: {
        ...PLAIN,
        priority: 'urgent',
        dueDate: '2026-12-10',
        labels: ['prod', 'report'],
        parent: { title: 'Release', description: 'Ship on Friday' },
        subtasks: [
          { title: 'Check the queue', status: 'done' },
          { title: 'Mute the stage', status: 'todo' },
          { title: 'Write the report', status: 'cancelled' },
        ],
      },
      expected: [
        'Task from the tracker',
        'Title: Weekend alerts',
        'Description:',
        'Production first',
        'Status: todo',
        'Priority: urgent',
        'Due date: 2026-12-10',
        'Labels: prod, report',
        'Parent task: Release',
        'Parent task description:',
        'Ship on Friday',
        'Subtasks:',
        '- Check the queue: done',
        '- Mute the stage: todo',
        '- Write the report: cancelled',
      ],
    },
    {
      name: 'a subtask whose parent has an empty description — its title only',
      input: { ...PLAIN, parent: { title: 'Release', description: '' } },
      expected: [
        'Task from the tracker',
        'Title: Weekend alerts',
        'Description:',
        'Production first',
        'Status: todo',
        'Parent task: Release',
      ],
    },
  ])('$name', ({ input, expected }) => {
    expect(taskText(input).split('\n')).toEqual(expected);
  });
});
