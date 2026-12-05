import { describe, expect, it } from 'vitest';
import {
  parseTaskDoneLine,
  parseTaskLine,
  type TaskDone,
  taskDoneLine,
  TrackerLabelsSchema,
  taskLine,
} from './tracker';

// AC-02.2, DC-3 (tracker-extras): case and edge spaces never make a second label, the first occurrence keeps its
// place, and the count limit is taken after duplicates are dropped. A control character, which would fake a line in
// the task's text, is refused.
describe('the labels of a task are normalized and limited', () => {
  const distinct = (count: number) =>
    Array.from({ length: count }, (_, index) => `label${index}`);

  it.each<{ name: string; input: string[]; expected: string[] | 'refused' }>([
    { name: 'spaces and case', input: [' Prod ', 'prod'], expected: ['prod'] },
    {
      name: 'first occurrence order',
      input: ['b', 'a', 'B'],
      expected: ['b', 'a'],
    },
    { name: 'a label of spaces', input: ['   '], expected: 'refused' },
    {
      name: '50 characters',
      input: ['x'.repeat(50)],
      expected: ['x'.repeat(50)],
    },
    { name: '51 characters', input: ['x'.repeat(51)], expected: 'refused' },
    { name: 'a line break inside', input: ['a\nb'], expected: 'refused' },
    { name: '21 distinct labels', input: distinct(21), expected: 'refused' },
    {
      name: '21 labels, 20 distinct',
      input: [...distinct(20), 'LABEL0'],
      expected: distinct(20),
    },
  ])('$name', ({ input, expected }) => {
    const result = TrackerLabelsSchema.safeParse(input);
    if (expected === 'refused') expect(result.success).toBe(false);
    else expect(result.data).toEqual(expected);
  });
});

// tracker-chat KD-4: the web reads the task's card from the first line of a manage_task result; a title with a colon
// keeps it, and a result that names no task stays the call's row.
describe('the first line of a manage_task result names its task', () => {
  const id = '0b6d1f2e-5c3a-4e8b-9f10-2a3b4c5d6e7f';

  it.each<{ name: string; result: string; expected: unknown }>([
    {
      name: 'a title with a colon, a second line',
      result: `${taskLine({ id, title: 'Alerts: prod' })}\nChanged. Status: done.`,
      expected: { id, title: 'Alerts: prod' },
    },
    {
      name: 'a result that names no task',
      result: 'Schedule 1: Alerts',
      expected: null,
    },
  ])('$name', ({ result, expected }) => {
    expect(parseTaskLine(result)).toEqual(expected);
  });
});

// design-extras KD-5: the web's task card reads what the tool did from the second line the tool wrote. Catches the
// writer and the reader drifting apart, an agent name with a quote or a dot cut short, and a plain comment read as
// forwarded.
describe('the second line of a manage_task result reads back as written', () => {
  it.each<{ name: string; done: TaskDone; expected: unknown }>([
    {
      name: 'delegated to an agent whose name has a quote and a dot',
      done: {
        action: 'delegate',
        agent: 'Log "v2". analyst',
        status: 'in_progress',
      },
      expected: { forwarded: false, agent: 'Log "v2". analyst' },
    },
    {
      name: 'delegated to the chat agent',
      done: { action: 'delegate', agent: null, status: 'in_progress' },
      expected: { forwarded: false, agent: null },
    },
    {
      name: 'a forwarded comment',
      done: { action: 'comment', forwarded: true, status: 'todo' },
      expected: { forwarded: true },
    },
    {
      name: 'a comment kept on the task',
      done: { action: 'comment', forwarded: false, status: 'todo' },
      expected: { forwarded: false },
    },
  ])('$name', ({ done, expected }) => {
    const result = `${taskLine({ id: 't-1', title: 'Alerts' })}\n${taskDoneLine(done)}`;
    expect(parseTaskDoneLine(result)).toEqual(expected);
  });
});
