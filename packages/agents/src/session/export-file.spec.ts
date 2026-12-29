import type { HistoryEntryKind } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { exportedEntries, filesExceedExportLimit } from './export-file';
import type { HistoryEntry } from './history-entries';

// DC-10, AC-03.5: the files of the tree are measured in base64 against 25 MiB before any byte is read — exactly the
// limit passes, one character more does not, and every file is padded to its own group of three bytes. The text of
// the finished file is measured in UTF-8 bytes by `exceedsFileLimit` (file-rules.spec.ts).
describe('filesExceedExportLimit measures the files in base64 against the export limit', () => {
  it.each<{ row: string; sizes: number[]; exceeds: boolean }>([
    {
      row: 'base64 exactly at the limit',
      sizes: [19_660_800],
      exceeds: false,
    },
    { row: 'one byte more', sizes: [19_660_801], exceeds: true },
    {
      row: 'each file padded on its own',
      sizes: [19_660_799, 1],
      exceeds: true,
    },
  ])('$row', ({ sizes, exceeds }) => {
    expect(filesExceedExportLimit(sizes)).toBe(exceeds);
  });
});

// The owner's instruction and memory in a platform message must not leave with the file, nor a message's context.
it('exportedEntries leaves platform messages and the context of a message out and keeps the numbers of the others', () => {
  const createdAt = new Date('2026-12-01T10:00:00.000Z');
  const row = (seq: number, kind: HistoryEntryKind, content = {}) =>
    ({ seq, kind, content, createdAt }) as HistoryEntry;
  expect(
    exportedEntries([
      row(1, 'task', { context: { now: 'x' } }),
      row(2, 'platform_message'),
      row(3, 'model_answer'),
    ]).map(({ seq, kind, content }) => [seq, kind, content]),
  ).toEqual([
    [1, 'task', { context: null }],
    [3, 'model_answer', {}],
  ]);
});
