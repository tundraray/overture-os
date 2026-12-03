import { describe, expect, it } from 'vitest';
import { diffTextLines, type DiffRow } from '@/components/line-diff';

const lines = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);
const text = (...parts: string[][]): string => parts.flat().join('\n');
const same = (from: number, to: number): DiffRow[] =>
  lines(from, to).map((line) => ({ kind: 'same', text: line }));

// KD-5, DC-8 (design-web.md; text-diff.md): signed lines, unchanged runs over 7 lines folded with 3 lines beside each
// change, and the summary the proposal block and the comparison heading both show.
describe('diffTextLines', () => {
  it.each<{
    name: string;
    before: string;
    after: string;
    rows: DiffRow[];
    added: number;
    removed: number;
  }>([
    {
      name: 'equal texts have no changes',
      before: 'a\nb',
      after: 'a\nb',
      rows: [],
      added: 0,
      removed: 0,
    },
    {
      name: 'an empty text against a text is all added',
      before: '',
      after: 'a\nb',
      rows: [
        { kind: 'added', text: 'a' },
        { kind: 'added', text: 'b' },
      ],
      added: 2,
      removed: 0,
    },
    {
      name: 'a changed line is removed, then added',
      before: 'a\nold\nc',
      after: 'a\nnew\nc',
      rows: [
        { kind: 'same', text: 'a' },
        { kind: 'removed', text: 'old' },
        { kind: 'added', text: 'new' },
        { kind: 'same', text: 'c' },
      ],
      added: 1,
      removed: 1,
    },
    {
      name: 'an unchanged run of 7 lines between changes stays open',
      before: text(['x'], lines(1, 7), ['y']),
      after: text(['X'], lines(1, 7), ['Y']),
      rows: [
        { kind: 'removed', text: 'x' },
        { kind: 'added', text: 'X' },
        ...same(1, 7),
        { kind: 'removed', text: 'y' },
        { kind: 'added', text: 'Y' },
      ],
      added: 2,
      removed: 2,
    },
    {
      name: 'an unchanged run of 8 lines between changes folds, 3 lines kept beside each change',
      before: text(['x'], lines(1, 8), ['y']),
      after: text(['X'], lines(1, 8), ['Y']),
      rows: [
        { kind: 'removed', text: 'x' },
        { kind: 'added', text: 'X' },
        ...same(1, 3),
        { kind: 'folded', lines: lines(4, 5) },
        ...same(6, 8),
        { kind: 'removed', text: 'y' },
        { kind: 'added', text: 'Y' },
      ],
      added: 2,
      removed: 2,
    },
    {
      name: 'runs at the start and the end keep 3 lines on the change side only',
      before: text(lines(1, 10), ['x'], lines(11, 20)),
      after: text(lines(1, 10), ['X'], lines(11, 20)),
      rows: [
        { kind: 'folded', lines: lines(1, 7) },
        ...same(8, 10),
        { kind: 'removed', text: 'x' },
        { kind: 'added', text: 'X' },
        ...same(11, 13),
        { kind: 'folded', lines: lines(14, 20) },
      ],
      added: 1,
      removed: 1,
    },
    {
      name: 'an empty line that appears is an added line',
      before: 'a\nb',
      after: 'a\n\nb',
      rows: [
        { kind: 'same', text: 'a' },
        { kind: 'added', text: '' },
        { kind: 'same', text: 'b' },
      ],
      added: 1,
      removed: 0,
    },
  ])('$name', ({ before, after, rows, added, removed }) => {
    expect(diffTextLines(before, after)).toEqual({ rows, added, removed });
  });

  // A crafted huge proposal must not freeze the tab: past the edit limit the comparison gives up.
  it('gives up on texts with more changed lines than the limit', () => {
    expect(diffTextLines('', text(lines(1, 6000)))).toBeUndefined();
  });
});
