import { describe, expect, it } from 'vitest';
import { filesExceedExportLimit } from './export-file';

// DC-10, AC-03.5: the files of the tree are measured in base64 against 25 MiB before any byte is read — exactly the
// limit passes, one character more does not, and every file is padded to its own group of three bytes. The text of
// the finished file is measured in UTF-8 bytes by `exceedsFileLimit` (file-rules.spec.ts).
describe('filesExceedExportLimit measures the files in base64 against the export limit', () => {
  it.each<{ row: string; sizes: number[]; exceeds: boolean }>([
    { row: 'no files', sizes: [], exceeds: false },
    {
      row: 'base64 exactly at the limit',
      sizes: [19_660_800],
      exceeds: false,
    },
    { row: 'one byte more', sizes: [19_660_801], exceeds: true },
    {
      row: 'under the limit in bytes, over it in base64',
      sizes: [20_000_000],
      exceeds: true,
    },
    {
      row: 'each file padded on its own',
      sizes: [19_660_799, 1],
      exceeds: true,
    },
  ])('$row', ({ sizes, exceeds }) => {
    expect(filesExceedExportLimit(sizes)).toBe(exceeds);
  });
});
