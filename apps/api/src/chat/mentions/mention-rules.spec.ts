import { describe, expect, it } from 'vitest';

import type { AgentHistoryEntry } from '@overture-os/agents';

import {
  conversationSnapshot,
  SNAPSHOT_CUT_LINE,
  snapshotPlacement,
} from './mention-rules';

const CUT_ENDING = `\n${SNAPSHOT_CUT_LINE}`;
const CUT_ENDING_BYTES = Buffer.byteLength(CUT_ENDING, 'utf8');

// KD-1, DC-1, DC-2, AC-01.6: where a snapshot lies — the entry up to 8 000 characters, a file past it, the file cut
// at the limit in UTF-8 bytes on a character's edge with the cut line last.
describe('snapshotPlacement', () => {
  it.each([
    {
      name: 'exactly 8 000 characters stays in the entry',
      text: 'a'.repeat(8000),
      maxFileBytes: 20_000,
      expected: { kind: 'inline' },
    },
    {
      name: 'one character more is a whole file',
      text: 'a'.repeat(8001),
      maxFileBytes: 20_000,
      expected: { kind: 'file', text: 'a'.repeat(8001) },
    },
    {
      name: 'exactly the file limit in bytes is the whole file',
      text: 'a'.repeat(9000),
      maxFileBytes: 9000,
      expected: { kind: 'file', text: 'a'.repeat(9000) },
    },
    {
      name: 'one byte over the limit is cut, the cut line last',
      text: 'a'.repeat(9001),
      maxFileBytes: 9000,
      expected: {
        kind: 'file',
        text: `${'a'.repeat(9000 - CUT_ENDING_BYTES)}${CUT_ENDING}`,
      },
    },
    {
      // 'я' is two bytes: an odd budget falls inside a character, which is left out whole.
      name: 'a multibyte character on the edge is left out whole',
      text: 'я'.repeat(9000),
      maxFileBytes: 9001 + CUT_ENDING_BYTES,
      expected: { kind: 'file', text: `${'я'.repeat(4500)}${CUT_ENDING}` },
    },
    {
      // 8 000 characters of 'я' are 16 000 bytes: the inline limit counts characters, not bytes.
      name: '8 000 multibyte characters stay in the entry',
      text: 'я'.repeat(8000),
      maxFileBytes: 9000,
      expected: { kind: 'inline' },
    },
  ])('$name', ({ text, maxFileBytes, expected }) => {
    const placement = snapshotPlacement(text, maxFileBytes);
    if (placement.kind === 'inline') {
      expect(expected).toEqual({ kind: 'inline' });
      return;
    }
    expect({
      kind: placement.kind,
      text: placement.bytes.toString('utf8'),
    }).toEqual(expected);
    expect(placement.bytes.byteLength).toBeLessThanOrEqual(maxFileBytes);
  });
});

const AT = new Date('2026-12-02T10:00:00.000Z');
const message = (
  seq: number,
  kind: 'task' | 'user_message',
  text: string,
): AgentHistoryEntry => ({
  seq,
  kind,
  createdAt: AT,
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
});
const answer = (seq: number, text: string): AgentHistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt: AT,
  content: {
    text,
    toolCalls: [],
    reasoning: null,
    generationId: 'generation-1',
    firstTokenAt: null,
  },
});

// AC-01.2: a conversation's snapshot is the user's messages and the main agent's answers in order, under their
// authors; tool results, subagents' reports, parent messages and empty answers are left out.
describe('conversationSnapshot', () => {
  it('keeps only messages and answers with text, in order', () => {
    const entries: AgentHistoryEntry[] = [
      message(1, 'task', 'Find the outage cause'),
      answer(2, ''),
      {
        seq: 3,
        kind: 'tool_result',
        createdAt: AT,
        content: {
          callId: 'call-1',
          tool: 'web_search',
          server: null,
          args: {},
          outcome: 'success',
          refusalReason: null,
          refusalDetail: null,
          text: 'TOOL RESULT TEXT',
          startedAt: null,
          finishedAt: null,
          file: null,
        },
      } as AgentHistoryEntry,
      {
        seq: 4,
        kind: 'child_report',
        createdAt: AT,
        content: {
          agentId: 'child-1',
          description: 'search',
          status: 'completed',
          reason: null,
          message: null,
          text: 'CHILD REPORT TEXT',
          document: null,
          toolCalls: 0,
          durationMs: 1,
        },
      } as AgentHistoryEntry,
      {
        seq: 5,
        kind: 'agent_message',
        createdAt: AT,
        content: { text: 'PARENT MESSAGE TEXT', agentId: 'parent-1' },
      },
      answer(6, 'The cache expired'),
      message(7, 'user_message', 'Why?'),
      answer(8, 'A config change'),
    ];
    expect(conversationSnapshot(entries)).toBe(
      'User: Find the outage cause\n\nAgent: The cache expired\n\nUser: Why?\n\nAgent: A config change',
    );
  });
});
