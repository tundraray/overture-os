import { sectionOrder } from './section-order';

// history-organisation DC-3, KD-2: the listed sections go first in the sent order, the rest after them in their
// former order; another's and unknown ids change nothing.
describe('sectionOrder', () => {
  it.each<{
    name: string;
    current: string[];
    requested: string[];
    expected: string[];
  }>([
    {
      name: 'every section listed — the sent order',
      current: ['a', 'b', 'c'],
      requested: ['c', 'a', 'b'],
      expected: ['c', 'a', 'b'],
    },
    {
      name: 'some listed — the rest follow in the former order',
      current: ['a', 'b', 'c', 'd'],
      requested: ['c'],
      expected: ['c', 'a', 'b', 'd'],
    },
    {
      name: 'another and unknown ids are skipped',
      current: ['a', 'b', 'c'],
      requested: ['x', 'b', 'y'],
      expected: ['b', 'a', 'c'],
    },
    {
      name: 'a repeated id takes one place',
      current: ['a', 'b', 'c'],
      requested: ['b', 'c', 'b'],
      expected: ['b', 'c', 'a'],
    },
    {
      name: 'an empty list keeps the former order',
      current: ['a', 'b', 'c'],
      requested: [],
      expected: ['a', 'b', 'c'],
    },
  ])('$name', ({ current, requested, expected }) => {
    expect(sectionOrder(current, requested)).toEqual(expected);
  });
});
