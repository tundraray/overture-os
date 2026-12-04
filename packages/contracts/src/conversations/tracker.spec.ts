import { describe, expect, it } from 'vitest';
import { TrackerLabelsSchema } from './tracker';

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
