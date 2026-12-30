import { describe, expect, it } from 'vitest';

import {
  diffFileEdit,
  diffFromPatch,
  diffTextLines,
  keptText,
  type DiffRow,
} from './line-diff';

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
    /** Matched as a subset: a changed line's place is proven by `keptText` below. */
    rows: object[];
    added: number;
    removed: number;
  }>([
    {
      name: 'equal texts have no changes',
      before: 'a\nb',
      after: 'a\nb',
      rows: [
        { kind: 'same', text: 'a' },
        { kind: 'same', text: 'b' },
      ],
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
    {
      name: 'two replaced Russian words are marked whole, spaces kept as typed',
      before: 'Шлюз  оплаты отказал утром, склад работал.',
      after: 'Шлюз оплаты  отказывал утром, склад стоял.',
      rows: [
        {
          kind: 'removed',
          pieces: [
            { text: 'Шлюз  оплаты ', changed: false },
            { text: 'отказал', changed: true },
            { text: ' утром, склад ', changed: false },
            { text: 'работал', changed: true },
            { text: '.', changed: false },
          ],
        },
        {
          kind: 'added',
          pieces: [
            { text: 'Шлюз оплаты  ', changed: false },
            { text: 'отказывал', changed: true },
            { text: ' утром, склад ', changed: false },
            { text: 'стоял', changed: true },
            { text: '.', changed: false },
          ],
        },
      ],
      added: 1,
      removed: 1,
    },
    {
      name: 'equal runs pair in order, neighbouring changed words make one mark, a line changed by more than half has none',
      before: 'one two three four five\nred green blue',
      after: 'one 2 3 four five\nred black white',
      rows: [
        {
          kind: 'removed',
          pieces: [
            { text: 'one ', changed: false },
            { text: 'two three', changed: true },
            { text: ' four five', changed: false },
          ],
        },
        {
          kind: 'removed',
          pieces: [{ text: 'red green blue', changed: false }],
        },
        {
          kind: 'added',
          pieces: [
            { text: 'one ', changed: false },
            { text: '2 3', changed: true },
            { text: ' four five', changed: false },
          ],
        },
        {
          kind: 'added',
          pieces: [{ text: 'red black white', changed: false }],
        },
      ],
      added: 2,
      removed: 2,
    },
    {
      name: 'unequal runs have no marks',
      before: 'one two three',
      after: 'one two four\nfive',
      rows: [
        {
          kind: 'removed',
          pieces: [{ text: 'one two three', changed: false }],
        },
        { kind: 'added', pieces: [{ text: 'one two four', changed: false }] },
        { kind: 'added', pieces: [{ text: 'five', changed: false }] },
      ],
      added: 2,
      removed: 1,
    },
  ])('$name', ({ before, after, rows, added, removed }) => {
    expect(diffTextLines(before, after)).toMatchObject({
      rows,
      added,
      removed,
    });
  });

  // A crafted huge proposal must not freeze the tab: past the edit limit the comparison gives up.
  it('gives up on texts with more changed lines than the limit', () => {
    expect(diffTextLines('', text(lines(1, 6000)))).toBeUndefined();
  });
});

// Catches: a new file too long to compare, whose text the user would agree to without seeing it.
it('a file change too large to compare lists every line', () => {
  const created = diffFileEdit('', text(lines(1, 6000)));
  expect(created).toMatchObject({ added: 6000, removed: 0 });
  expect(created.rows).toHaveLength(6000);
  expect(created.rows.at(-1)).toMatchObject({
    kind: 'added',
    text: 'line 6000',
  });
});

// KD-6, Invariant 3 (chat-elements design-web.md; text-diff.md, part 9): a changed place is a run of «+» and «−» lines
// between unchanged ones; the kept places give their «+» lines, the dropped ones their «−» lines. Catches: a text that
// loses an unchanged line (folded ones included), takes the lines of a dropped place, or mixes the places up.
describe('keptText', () => {
  const opened = text(['a', 'old 1', 'b'], lines(1, 9), ['old 3', 'c']);
  const proposal = text(['a', 'new 1', 'b', 'inserted'], lines(1, 9), ['c']);

  it('numbers each changed line with its place', () => {
    const diff = diffTextLines(opened, proposal)!;
    const changed = diff.rows.flatMap((row) =>
      row.kind === 'added' || row.kind === 'removed'
        ? [`${row.kind} ${row.text} @${row.place}`]
        : [],
    );
    expect(changed).toEqual([
      'removed old 1 @0',
      'added new 1 @0',
      'added inserted @1',
      'removed old 3 @2',
    ]);
    expect(diff.places).toBe(3);
  });

  it.each<{ name: string; kept: number[]; result: string }>([
    {
      name: 'one of three dropped gives the other two changes',
      kept: [0, 2],
      result: text(['a', 'new 1', 'b'], lines(1, 9), ['c']),
    },
    {
      name: 'only the middle place kept',
      kept: [1],
      result: text(['a', 'old 1', 'b', 'inserted'], lines(1, 9), [
        'old 3',
        'c',
      ]),
    },
  ])('$name', ({ kept, result }) => {
    expect(keptText(diffTextLines(opened, proposal)!, new Set(kept))).toBe(
      result,
    );
  });

  it.each<{ name: string; before: string; after: string }>([
    { name: 'an empty opened text', before: '', after: 'a\nb' },
    { name: 'a trailing line break', before: 'a\n', after: 'a\nb\n' },
    { name: 'three places', before: opened, after: proposal },
  ])('keeps $name exact', ({ before, after }) => {
    const diff = diffTextLines(before, after)!;
    const all = new Set(Array.from({ length: diff.places }, (_, at) => at));
    expect(keptText(diff, all)).toBe(after);
    expect(keptText(diff, new Set())).toBe(before);
  });
});

describe('diffFromPatch', () => {
  // Catches: the file names of a comparison counted as changes, a removed line that begins with dashes lost, or the
  // text of a new file read as unchanged lines.
  it.each<{
    name: string;
    patch: string;
    change: 'add' | 'update';
    changed: string[];
  }>([
    {
      name: 'a unified comparison with the names of the files',
      patch:
        '--- a/q.sql\n+++ b/q.sql\n@@ -1,3 +1,3 @@\n select 1\n--- old note\n+-- new note\n from t\n\\ No newline at end of file\n',
      change: 'update',
      changed: ['removed -- old note', 'added -- new note'],
    },
    {
      name: 'the text of a new file alone',
      patch: 'first\n-second\n',
      change: 'add',
      changed: ['added first', 'added -second'],
    },
  ])('$name', ({ patch, change, changed }) => {
    const diff = diffFromPatch(patch, change);
    expect(
      diff.rows.flatMap((row) =>
        row.kind === 'added' || row.kind === 'removed'
          ? [`${row.kind} ${row.text}`]
          : [],
      ),
    ).toEqual(changed);
    expect(diff.added + diff.removed).toBe(changed.length);
  });
});
