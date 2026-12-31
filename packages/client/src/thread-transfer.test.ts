import { describe, expect, it } from 'vitest';

import { exportFileName } from './thread-transfer';

/** Two Cyrillic letters, spelled by code: the code itself stays English. */
const CYRILLIC = String.fromCodePoint(0x4_36, 0x4_3e);

// The export file's name. Red when a character a file name cannot hold reaches the name, or a
// conversation without a title gives ".json".
describe('exportFileName — the name of the export file', () => {
  it.each<{
    readonly name: string;
    readonly title: string | null | undefined;
    readonly expected: string;
  }>([
    {
      name: 'a title',
      title: 'Weekly payments review',
      expected: 'Weekly payments review.json',
    },
    {
      name: 'no title: the untitled name of the interface language',
      title: undefined,
      expected: 'New conversation.json',
    },
    {
      name: 'a title of spaces only',
      title: '   ',
      expected: 'New conversation.json',
    },
    {
      name: 'characters a file name cannot hold become "-"',
      title: 'Q3/Q4: plan? <draft> "v2" a\\b|c*d\te',
      expected: 'Q3-Q4- plan- -draft- -v2- a-b-c-d-e.json',
    },
    {
      name: 'Cyrillic is kept',
      title: CYRILLIC,
      expected: `${CYRILLIC}.json`,
    },
  ])('$name', ({ title, expected }) => {
    expect(exportFileName(title, 'New conversation')).toBe(expected);
  });
});
