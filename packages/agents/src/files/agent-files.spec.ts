import type { FileSummary } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';

import type { HistoryEntry } from '../session/history-entries';
import { agentFiles } from './agent-files';

const file = (id: string, name: string): FileSummary => ({
  id,
  name,
  mediaType: 'text/csv',
  kind: 'text',
  size: 10,
});

const REPORT = file('00000000-0000-4000-8000-000000000001', 'report.csv');
const SCREEN = file('00000000-0000-4000-8000-000000000002', 'screen.png');
const SAVED = file('00000000-0000-4000-8000-000000000003', 'incidents.csv');
const LATER = file('00000000-0000-4000-8000-000000000004', 'later.pdf');
const CHILD_SAVED = file('00000000-0000-4000-8000-000000000005', 'child.md');

const createdAt = new Date('2026-12-01T10:00:00Z');

const task = (seq: number, files: FileSummary[]): HistoryEntry => ({
  seq,
  kind: 'task',
  createdAt,
  content: { text: 'go', record: null, schedule: null, sentAt: null, files },
});

const message = (seq: number, files: FileSummary[]): HistoryEntry => ({
  seq,
  kind: 'user_message',
  createdAt,
  content: {
    text: 'and this',
    record: null,
    schedule: null,
    sentAt: null,
    files,
  },
});

const result = (seq: number, saved: FileSummary | null): HistoryEntry => ({
  seq,
  kind: 'tool_result',
  createdAt,
  content: {
    callId: `call-${seq}`,
    tool: saved === null ? 'read_file' : 'save_file',
    server: null,
    args: {},
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text: 'done',
    startedAt: null,
    finishedAt: null,
    file: saved,
  },
});

// KD-2, Invariant 2: an agent reads only the files its history refers to. A fork subagent also sees its parent's
// entries through its start (DC-9), never what the parent added after it; a file a child saved stays out of the
// parent's list (AC-05.4); a file the agent saved itself stays in it (AC-04.4).
describe('agentFiles is the files the agent history refers to', () => {
  const parent = [task(1, [REPORT]), result(2, null), message(3, [LATER])];

  it.each<{
    row: string;
    own: HistoryEntry[];
    parent: { entries: HistoryEntry[]; throughSeq: number } | null;
    expected: FileSummary[];
  }>([
    {
      row: 'own attachments of task and user_message and the file it saved, each once',
      own: [
        task(1, [REPORT]),
        message(2, [SCREEN, REPORT]),
        result(3, SAVED),
        result(4, null),
      ],
      parent: null,
      expected: [REPORT, SCREEN, SAVED],
    },
    {
      row: 'fork subagent sees the parent files through its start, not the ones added after it',
      own: [task(1, []), result(2, CHILD_SAVED)],
      parent: { entries: parent, throughSeq: 2 },
      expected: [REPORT, CHILD_SAVED],
    },
    {
      row: 'subagent that is not a fork sees no file of its parent',
      own: [task(1, [SCREEN])],
      parent: null,
      expected: [SCREEN],
    },
    {
      row: 'parent does not see the file its child saved',
      own: parent,
      parent: null,
      expected: [REPORT, LATER],
    },
  ])('$row', ({ own, parent: inherited, expected }) => {
    expect(agentFiles({ own, parent: inherited })).toEqual(expected);
  });
});
