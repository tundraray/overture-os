import { THREAD_TITLE_MAX_LENGTH } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import {
  importedTitle,
  withNewFileIds,
  withNewReportDocuments,
} from './import-file';

const OLD = '0b5f8a52-6c0e-4c6f-9d43-2f1a7c3e9b10';
const NEW = 'f2d4c6a8-1b3e-4f5a-8c7d-9e0f1a2b3c4d';
const OTHER = '7a1c3e5b-2d4f-4a6c-8e0b-1d3f5a7c9e2b';
const fileIds = new Map([[OLD, NEW]]);

const summary = (id: string) => ({
  id,
  name: 'notes.md',
  mediaType: 'text/markdown',
  kind: 'text',
  size: 3,
});

// DC-12: every place an entry or a full result refers to a file by its id points at the new row afterwards, and no
// other text changes — a uuid is unique, so the id is found wherever it stands.
describe('withNewFileIds replaces each old file id by its new one', () => {
  it.each<{ row: string; value: unknown; expected: unknown }>([
    {
      row: "the attachments of the employee's message",
      value: { text: 'look', files: [summary(OLD)] },
      expected: { text: 'look', files: [summary(NEW)] },
    },
    {
      row: 'the arguments and the text of a read_file call',
      value: {
        text: `Reading ${OLD}`,
        toolCalls: [
          {
            callId: 'c1',
            tool: 'read_file',
            server: null,
            args: { fileId: OLD },
          },
        ],
      },
      expected: {
        text: `Reading ${NEW}`,
        toolCalls: [
          {
            callId: 'c1',
            tool: 'read_file',
            server: null,
            args: { fileId: NEW },
          },
        ],
      },
    },
    {
      row: 'the result of a save_file call',
      value: { tool: 'save_file', file: summary(OLD) },
      expected: { tool: 'save_file', file: summary(NEW) },
    },
    {
      row: 'the file list of a compaction summary',
      value: { summary: `Files: notes.md (${OLD})`, throughSeq: 4 },
      expected: { summary: `Files: notes.md (${NEW})`, throughSeq: 4 },
    },
    {
      row: 'the value and the text of a full result',
      value: { callId: 'c1', value: { ids: [OLD] }, text: `[${OLD}]` },
      expected: { callId: 'c1', value: { ids: [NEW] }, text: `[${NEW}]` },
    },
    {
      row: 'an id the file does not hold',
      value: { files: [summary(OTHER)] },
      expected: { files: [summary(OTHER)] },
    },
  ])('$row', ({ value, expected }) => {
    expect(withNewFileIds(value, fileIds)).toEqual(expected);
  });
});

const report = (documentId: number, text: string) => ({
  seq: 3,
  kind: 'child_report' as const,
  callId: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  content: {
    agentId: 'child',
    description: 'research',
    status: 'completed' as const,
    reason: null,
    message: null,
    text,
    document: { id: documentId, title: 'Report' },
    toolCalls: 2,
    durationMs: 100,
  },
});

// DC-12: a document id is a number, so only the document field of a subagent's report is rewritten.
describe('withNewReportDocuments rewrites only the document of a report', () => {
  it.each<{ row: string; entry: ReturnType<typeof report>; expected: unknown }>(
    [
      {
        row: 'the document of a report',
        entry: report(12, 'Done'),
        expected: report(40, 'Done'),
      },
      {
        row: 'a number equal to the document id in the text',
        entry: report(12, 'Found 12 sources'),
        expected: report(40, 'Found 12 sources'),
      },
      {
        row: 'a document the file does not hold',
        entry: report(7, 'Done'),
        expected: report(7, 'Done'),
      },
    ],
  )('$row', ({ entry, expected }) => {
    expect(withNewReportDocuments([entry], new Map([[12, 40]]))).toEqual([
      expected,
    ]);
  });
});

// DC-16: the source's title, a space and the mark, cut at the title limit; an untitled source stays untitled.
describe('importedTitle', () => {
  it.each<{ row: string; source: string | null; expected: string }>([
    { row: 'title and mark', source: 'Plan', expected: 'Plan (import)' },
    { row: 'untitled source', source: null, expected: '' },
    {
      row: 'cut at the limit after the mark',
      source: 'a'.repeat(THREAD_TITLE_MAX_LENGTH - 3),
      expected: `${'a'.repeat(THREAD_TITLE_MAX_LENGTH - 3)} (i`,
    },
  ])('$row', ({ source, expected }) => {
    expect(importedTitle(source, '(import)')).toBe(expected);
  });
});
