import { describe, expect, it } from 'vitest';

import type { HistoryEntry } from '../session/history-entries';

import { reAsksOf } from './training-reads';

const createdAt = new Date('2026-12-14T05:00:00Z');

function report(agentId: string): HistoryEntry {
  return {
    seq: 0,
    kind: 'child_report',
    createdAt,
    content: {
      agentId,
      description: 'Deep agent',
      status: 'completed',
      reason: null,
      message: null,
      text: 'Done',
      document: null,
      toolCalls: 0,
      durationMs: 1,
    },
  };
}

function user(text: string): HistoryEntry {
  return {
    seq: 0,
    kind: 'user_message',
    createdAt,
    content: {
      text,
      tools: [],
      schedule: null,
      sentAt: null,
      files: [],
      mentions: [],
      context: null,
      installationId: null,
    },
  };
}

function started(tool: string): HistoryEntry {
  return {
    seq: 0,
    kind: 'tool_result',
    createdAt,
    content: {
      callId: 'call',
      tool,
      server: null,
      args: {},
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: 'Started',
      startedAt: null,
      finishedAt: null,
      file: null,
      sources: [],
    },
  };
}

// Catches: the next task asked in the same chat counted as a re-ask of the run before it.
describe('reAsksOf', () => {
  it.each([
    {
      name: 'messages after the report up to the next report',
      entries: [user('task'), report('run'), user('no, wrong'), user('again')],
      expected: ['no, wrong', 'again'],
    },
    {
      name: 'a message that starts another run is that run’s task',
      entries: [
        report('run'),
        user('not quite'),
        user('new task'),
        started('start_deep_agent'),
        report('next'),
        user('about the next run'),
      ],
      expected: ['not quite'],
    },
    {
      name: 'a start by start_agent ends the re-asks too',
      entries: [report('run'), user('new task'), started('start_agent')],
      expected: [],
    },
    {
      name: 'a call of another tool does not end the re-asks',
      entries: [report('run'), user('check it'), started('read_skill')],
      expected: ['check it'],
    },
    {
      name: 'no report of the run, no re-asks',
      entries: [report('other'), user('again')],
      expected: [],
    },
  ])('$name', async ({ entries, expected }) => {
    const history = { after: () => Promise.resolve(entries) };
    expect(await reAsksOf(history, 'chat', 'run')).toEqual(expected);
  });
});
