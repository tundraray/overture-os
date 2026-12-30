// design-steps.md KD-5, AC-02.2 (rule). Pure: the message assembly of the compaction step with the overflow mark set. Real `cutText`; no database.
import { describe, expect, it } from 'vitest';

import type { AnswerCall, HistoryEntry } from '../session/history-entries';
import { resultForModel } from '../tools/results/large-result';

import type { AgentTurnMessage } from './mastra-turn';
import {
  buildProviderMessages,
  envelope,
  SUMMARY_HEADING,
  withToolReferences,
} from './provider-messages';

const AT = new Date('2026-11-28T10:00:00.000Z');
const PREVIEW_CHARS = 10;

const call = (
  callId: string,
  tool: string,
  server: string | null,
): AnswerCall => ({
  callId,
  tool,
  server,
  args: {},
});
const answer = (seq: number, calls: AnswerCall[]): HistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt: AT,
  content: {
    text: '',
    toolCalls: calls,
    generationId: 'generation-1',
    firstTokenAt: null,
  },
});
const result = (seq: number, made: AnswerCall, text: string): HistoryEntry => ({
  seq,
  kind: 'tool_result',
  createdAt: AT,
  content: {
    callId: made.callId,
    tool: made.tool,
    server: made.server,
    args: {},
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text,
    startedAt: null,
    finishedAt: null,
    sources: [],
    file: null,
  },
});
/** The result with two numbered sources (chat-elements KD-1). */
const sourced = (seq: number, made: AnswerCall, text: string): HistoryEntry => {
  const entry = result(seq, made, text);
  if (entry.kind !== 'tool_result') throw new Error('not a tool result');
  return {
    ...entry,
    content: {
      ...entry.content,
      sources: [
        { number: 1, title: 'Runbook', url: 'https://runbooks.example/1' },
        { number: 2, title: 'dashboard', url: 'https://dash.example/2' },
      ],
    },
  };
};
/** The result of a call that opened a tool. */
const opening = (seq: number, made: AnswerCall, text: string): HistoryEntry => {
  const entry = result(seq, made, text);
  if (entry.kind !== 'tool_result') throw new Error('not a tool result');
  return {
    ...entry,
    content: {
      ...entry.content,
      tools: [
        {
          name: 'search',
          description: 'Searches the pages',
          schema: '{"type":"object"}',
        },
      ],
    },
  };
};
const userMessage = (seq: number, text: string): HistoryEntry => ({
  seq,
  kind: 'user_message',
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
const agentMessage = (seq: number, text: string): HistoryEntry => ({
  seq,
  kind: 'agent_message',
  createdAt: AT,
  content: { text, agentId: 'parent-1' },
});
const compaction = (seq: number, summary: string): HistoryEntry => ({
  seq,
  kind: 'compaction',
  createdAt: AT,
  content: { summary, throughSeq: 0, tailPreviewChars: null },
});

const mcp = call('c1', 'search_logs', 'logs');
const page = call('c2', 'read_tool_result', null);
const mcpName = 'mcp__logs__search_logs';
/** Two results of one answer; the model message they make, with the data each result shows. */
const twoResults = (mcpText: string, pageText: string): HistoryEntry[] => [
  answer(1, [mcp, page]),
  result(2, mcp, mcpText),
  result(3, page, pageText),
];
const toolMessages = (
  mcpData: string,
  pageData: string,
): AgentTurnMessage[] => [
  {
    role: 'assistant',
    content: '',
    toolCalls: [
      { toolCallId: 'c1', toolName: mcpName, args: {} },
      { toolCallId: 'c2', toolName: 'read_tool_result', args: {} },
    ],
  },
  {
    role: 'tool',
    results: [
      {
        toolCallId: 'c1',
        toolName: mcpName,
        output: envelope('tool search_logs', 'logs', mcpData),
      },
      {
        toolCallId: 'c2',
        toolName: 'read_tool_result',
        output: envelope('tool read_tool_result', 'agents', pageData),
      },
    ],
  },
];

const long = 'abcdefghijklmno';
const stored = 'x'.repeat(50);
const wrapped = resultForModel(
  'c0',
  { value: stored, text: stored },
  { storeFromChars: 20, previewChars: PREVIEW_CHARS },
).text;

describe('with the overflow mark set, the compaction step shows tool results by their start', () => {
  // Catches: the cut applied to every record or to the stored history; the cut when the mark is clear, which would shorten every ordinary summary input.
  it.each<{
    readonly row: string;
    readonly previewChars: number | undefined;
    readonly entries: HistoryEntry[];
    readonly expected: AgentTurnMessage[];
  }>([
    {
      row: 'mark set: an MCP result and a read_tool_result page longer than previewChars are cut with the count',
      previewChars: PREVIEW_CHARS,
      entries: twoResults(long, `${long}xy`),
      expected: toolMessages(
        'abcdefghij\nresult cut by 5 characters',
        'abcdefghij\nresult cut by 7 characters',
      ),
    },
    {
      // chat-elements AC-01.1: the model reads every source's number, title and address after a cut result.
      row: 'mark set: a cut result still ends with every source line',
      previewChars: PREVIEW_CHARS,
      entries: [
        answer(1, [mcp, page]),
        sourced(2, mcp, long),
        result(3, page, 'short'),
      ],
      expected: toolMessages(
        'abcdefghij\nresult cut by 5 characters\n[1] Runbook — https://runbooks.example/1\n[2] dashboard — https://dash.example/2',
        'short',
      ),
    },
    {
      row: 'mark set: a cut result still ends with every tool it opened, whole',
      previewChars: PREVIEW_CHARS,
      entries: [
        answer(1, [mcp, page]),
        opening(2, mcp, long),
        result(3, page, 'short'),
      ],
      expected: toolMessages(
        'abcdefghij\nresult cut by 5 characters\n\nTool search\nSearches the pages\nArguments (JSON Schema): {"type":"object"}',
        'short',
      ),
    },
    {
      row: 'mark set: a stored result wrapper is not cut again',
      previewChars: PREVIEW_CHARS,
      entries: twoResults(wrapped, 'short'),
      expected: toolMessages(wrapped, 'short'),
    },
    {
      row: 'mark set: a long user message, agent message and summary stay whole',
      previewChars: PREVIEW_CHARS,
      entries: [
        compaction(4, long),
        userMessage(5, long),
        agentMessage(6, long),
      ],
      expected: [
        {
          role: 'user',
          content: `${SUMMARY_HEADING}\n${envelope('summary of the earlier history', 'agents', long)}`,
        },
        { role: 'user', content: long },
        {
          role: 'user',
          content: envelope('parent agent message', 'parent-1', long),
        },
      ],
    },
    {
      row: 'mark clear: the same long results stay whole',
      previewChars: undefined,
      entries: twoResults(long, `${long}xy`),
      expected: toolMessages(long, `${long}xy`),
    },
  ])('$row', ({ previewChars, entries, expected }) => {
    const before = structuredClone(entries);

    const messages = withToolReferences(
      buildProviderMessages({
        entries,
        startSeq: 0,
        startTools: [],
        ...(previewChars === undefined
          ? {}
          : { toolResultPreviewChars: previewChars }),
      }),
      false,
    );

    expect(messages).toEqual(expected);
    // The history the user reads is not changed by the cut.
    expect(entries).toEqual(before);
  });
});

// context-compaction KD-5, AC-03.3: after a compaction whose last step was larger than the tail's room, every call
// shows the tail's long tool results by their start, and what came after the compaction whole.
describe('the tail of a compaction with tailPreviewChars shows long tool results by their start', () => {
  // Catches: the preview not applied to the tail, or applied to the entries written after the compaction.
  it('cuts a tail result and keeps a result after the compaction whole', () => {
    const entries: HistoryEntry[] = [
      answer(4, [mcp]),
      result(5, mcp, long),
      {
        seq: 6,
        kind: 'compaction',
        createdAt: AT,
        content: {
          summary: 'earlier',
          throughSeq: 3,
          tailPreviewChars: PREVIEW_CHARS,
        },
      },
      answer(7, [page]),
      result(8, page, long),
    ];

    const messages = buildProviderMessages({
      entries,
      startSeq: 0,
      startTools: [],
    });

    expect(messages).toEqual([
      {
        role: 'user',
        content: `${SUMMARY_HEADING}\n${envelope('summary of the earlier history', 'agents', 'earlier')}`,
      },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ toolCallId: 'c1', toolName: mcpName, args: {} }],
      },
      {
        role: 'tool',
        results: [
          {
            toolCallId: 'c1',
            toolName: mcpName,
            output: envelope(
              'tool search_logs',
              'logs',
              'abcdefghij\nresult cut by 5 characters',
            ),
          },
        ],
      },
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { toolCallId: 'c2', toolName: 'read_tool_result', args: {} },
        ],
      },
      {
        role: 'tool',
        results: [
          {
            toolCallId: 'c2',
            toolName: 'read_tool_result',
            output: envelope('tool read_tool_result', 'agents', long),
          },
        ],
      },
    ]);
  });
});
