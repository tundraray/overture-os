// context-compaction KD-5, AC-03.2: the tail is the longest end of whole steps in a quarter of the history's room.
import { describe, expect, it } from 'vitest';

import type { HistoryEntry } from '../../session/history-entries';
import { tailBoundary } from './tail-boundary';

const createdAt = new Date('2026-12-05T10:00:00Z');

/** Threshold 9 000 and answer room 1 000 leave the tail 2 000 tokens. */
const THRESHOLD = 9000;
const OUTPUT_ROOM = 1000;

function answer(seq: number, callIds: readonly string[]): HistoryEntry {
  return {
    seq,
    kind: 'model_answer',
    createdAt,
    content: {
      text: '',
      toolCalls: callIds.map((callId) => ({
        callId,
        tool: 'read_page',
        server: null,
        args: {},
      })),
      generationId: 'generation-1',
      firstTokenAt: null,
    },
  };
}

/** A result of about `tokens` tokens of the estimate (four bytes a token). */
function result(seq: number, callId: string, tokens: number): HistoryEntry {
  return {
    seq,
    kind: 'tool_result',
    createdAt,
    content: {
      callId,
      tool: 'read_page',
      server: null,
      args: {},
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: 'x'.repeat(tokens * 4),
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
    },
  };
}

function userMessage(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'user_message',
    createdAt,
    content: {
      text: 'go on',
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

function press(seq: number, callId: string): HistoryEntry {
  return {
    seq,
    kind: 'action_call',
    createdAt,
    content: {
      source: 'button',
      call: {
        callId,
        tool: 'plugin__notes__add_note',
        server: null,
        args: {},
        action: { plugin: { key: 'notes', name: 'Notes' }, title: 'Add note' },
      },
    },
  };
}

function continued(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'event',
    createdAt,
    content: { event: 'continued', reason: null, model: null },
  };
}

function summary(seq: number, throughSeq: number): HistoryEntry {
  return {
    seq,
    kind: 'compaction',
    createdAt,
    content: { summary: 'earlier', throughSeq, tailPreviewChars: null },
  };
}

describe('the tail boundary keeps the last whole steps that fit a quarter of the room', () => {
  // Catches: a boundary between a call and its result; a last step dropped; a tail larger than its room; a tail
  // when the summary would cover nothing; a previous summary or a transcript counted into the tail.
  it.each<{
    readonly row: string;
    readonly entries: HistoryEntry[];
    readonly throughSeq: number;
    readonly tailEntries: number;
    readonly oversized: boolean;
  }>([
    {
      row: 'several steps fit; the next one would pass the room',
      entries: [
        userMessage(1),
        answer(2, ['c0']),
        result(3, 'c0', 10),
        answer(4, ['c1']),
        result(5, 'c1', 1000),
        answer(6, ['c2']),
        result(7, 'c2', 500),
        answer(8, ['c3']),
        result(9, 'c3', 500),
        answer(10, []),
      ],
      throughSeq: 5,
      tailEntries: 5,
      oversized: false,
    },
    {
      row: 'a press of a button stays with its result, whatever the model wrote between them',
      entries: [
        userMessage(1),
        answer(2, ['c0']),
        result(3, 'c0', 10),
        press(4, 'p1'),
        answer(5, []),
        result(6, 'p1', 1990),
        answer(7, []),
      ],
      throughSeq: 6,
      tailEntries: 1,
      oversized: false,
    },
    {
      row: 'a step whose results together pass the room stays whole on the summary side',
      entries: [
        userMessage(1),
        answer(2, ['c0']),
        result(3, 'c0', 10),
        answer(4, ['c1', 'c2']),
        result(5, 'c1', 1750),
        result(6, 'c2', 250),
        answer(7, []),
      ],
      throughSeq: 6,
      tailEntries: 1,
      oversized: false,
    },
    {
      row: 'the last step larger than the room is the tail, by previews',
      entries: [
        userMessage(1),
        answer(2, ['c1']),
        result(3, 'c1', 10),
        answer(4, ['c2']),
        result(5, 'c2', 3000),
      ],
      throughSeq: 3,
      tailEntries: 2,
      oversized: true,
    },
    {
      row: 'a single step leaves the tail empty',
      entries: [userMessage(1), answer(2, ['c1']), result(3, 'c1', 3000)],
      throughSeq: 3,
      tailEntries: 0,
      oversized: false,
    },
    {
      row: 'what the step writes first goes after the boundary with the last step',
      entries: [
        userMessage(1),
        answer(2, ['c1']),
        result(3, 'c1', 10),
        answer(4, []),
        continued(5),
      ],
      throughSeq: 3,
      tailEntries: 2,
      oversized: false,
    },
    {
      row: 'a previous summary and what it covers stay out of the tail',
      entries: [
        answer(4, ['c1']),
        result(5, 'c1', 10),
        summary(6, 3),
        userMessage(7),
        answer(8, []),
      ],
      throughSeq: 5,
      tailEntries: 2,
      oversized: false,
    },
    {
      row: 'the trainer transcript of an inherited history stays out of the tail',
      entries: [
        summary(5, 5),
        continued(6),
        answer(7, ['c1']),
        result(8, 'c1', 10),
        answer(9, []),
      ],
      throughSeq: 8,
      tailEntries: 1,
      oversized: false,
    },
  ])('$row', ({ entries, throughSeq, tailEntries, oversized }) => {
    const boundary = tailBoundary({
      entries,
      threshold: THRESHOLD,
      outputRoom: OUTPUT_ROOM,
    });

    expect(boundary).toMatchObject({ throughSeq, tailEntries, oversized });
  });
});
