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

const WITH_SUBTASKS: TaskTextInput = {
  ...PLAIN,
  subtasks: [
    { title: 'Check the queue', status: 'done' },
    { title: 'Mute the stage', status: 'todo' },
    { title: 'Write the report', status: 'cancelled' },
  ],
};

// tracker-extras KD-5, AC-05.1 – AC-05.3: the priority, the due date, the labels, the parent and the subtasks lines of
// the task's text — each only when it has a value, values of the contract in both languages.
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
      name: 'urgent, a due date and two labels — three lines, labels in their order',
      input: {
        ...PLAIN,
        priority: 'urgent',
        dueDate: '2026-12-10',
        labels: ['prod', 'report'],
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
      ],
    },
    {
      name: 'a subtask whose parent has a description — its title and description',
      input: {
        ...PLAIN,
        parent: { title: 'Release', description: 'Ship on Friday' },
      },
      expected: [
        'Task from the tracker',
        'Title: Weekend alerts',
        'Description:',
        'Production first',
        'Status: todo',
        'Parent task: Release',
        'Parent task description:',
        'Ship on Friday',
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
    {
      name: 'a task with three subtasks — three lines in their order with their statuses',
      input: WITH_SUBTASKS,
      expected: [
        'Task from the tracker',
        'Title: Weekend alerts',
        'Description:',
        'Production first',
        'Status: todo',
        'Subtasks:',
        '- Check the queue: done',
        '- Mute the stage: todo',
        '- Write the report: cancelled',
      ],
    },
    {
      name: 'the same task in ru — the priority and status values stay the contract values',
      input: { ...WITH_SUBTASKS, language: 'ru', priority: 'high' },
      expected: [
        'Задача из трекера',
        'Название: Weekend alerts',
        'Описание:',
        'Production first',
        'Статус: todo',
        'Приоритет: high',
        'Подзадачи:',
        '- Check the queue: done',
        '- Mute the stage: todo',
        '- Write the report: cancelled',
      ],
    },
  ])('$name', ({ input, expected }) => {
    expect(taskText(input).split('\n')).toEqual(expected);
  });
});
