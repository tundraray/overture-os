import { describe, expect, it } from 'vitest';
import enShell from '@/i18n/translations/en/shell.json';
import ruShell from '@/i18n/translations/ru/shell.json';
import { exportFileName } from '@/components/export-thread';

// DC-7, MC-10: the export file's name. Red when a character a file name cannot hold reaches the name, or a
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
      // A Cyrillic title from the catalogue: lint keeps Cyrillic literals out of code.
      name: 'Cyrillic is kept',
      title: ruShell.export.untitled,
      expected: `${ruShell.export.untitled}.json`,
    },
  ])('$name', ({ title, expected }) => {
    expect(exportFileName(title, enShell.export.untitled)).toBe(expected);
  });
});
