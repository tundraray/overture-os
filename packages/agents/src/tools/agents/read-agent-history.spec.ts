import { createLogger } from '@overture-os/common';
import type { ToolResultsRepository } from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import type { HistoryEntry } from '../../session/history-entries';
import { createToolResultTools } from '../results/tool-result-tools';
import type { OutsideAgentTool, ToolCaller, ToolRunResult } from '../tool';

import { createReadAgentHistoryTool } from './read-agent-history';

const AT = new Date('2026-12-05T10:00:00.000Z');

/** An entry of a history: the kind and content are checked together by the type. */
function entry(
  seq: number,
  kindAndContent: Pick<HistoryEntry, 'kind' | 'content'>,
): HistoryEntry {
  // A row of the table passes a matching kind and content; TypeScript cannot correlate them through Pick.
  return { seq, createdAt: AT, ...kindAndContent } as HistoryEntry;
}

const RESULT_BASE = {
  server: null,
  args: {},
  refusalReason: null,
  refusalDetail: null,
  startedAt: null,
  finishedAt: null,
  file: null,
} as const;

describe('the read history keeps the page rules', () => {
  it.each<[string, Pick<HistoryEntry, 'kind' | 'content'>, string]>([
    [
      'a model answer: text and calls, no reasoning',
      {
        kind: 'model_answer',
        content: {
          text: 'Looking at the logs.',
          toolCalls: [
            {
              callId: 'c1',
              tool: 'mcp__logs__search',
              server: 'logs',
              args: { q: 'error' },
            },
            { callId: 'c2', tool: 'list_agents', server: null, args: {} },
          ],
          reasoning: [
            { text: 'secret thoughts', providerMetadata: null, model: 'm' },
          ],
        },
      },
      '[#3 model_answer]\nLooking at the logs.\ncall c1: mcp__logs__search (server logs) {"q":"error"}\ncall c2: list_agents {}\n',
    ],
    [
      'an answer of an agent the CLI started itself names the call it works in',
      {
        kind: 'model_answer',
        content: { text: 'Tests pass.', toolCalls: [], parentCallId: 'c1' },
      },
      '[#3 model_answer parent=c1]\nTests pass.\n',
    ],
    [
      'a stored result keeps its wrapper text',
      {
        kind: 'tool_result',
        content: {
          ...RESULT_BASE,
          callId: 'c1',
          tool: 'mcp__logs__search',
          server: 'logs',
          outcome: 'success',
          text: '[stored result] Output too large ... callId "c1".',
        },
      },
      '[#3 tool_result callId=c1 tool=mcp__logs__search server=logs outcome=success]\n[stored result] Output too large ... callId "c1".\n',
    ],
    [
      'a compaction without its summary',
      {
        kind: 'compaction',
        content: { summary: 'SUMMARY', throughSeq: 2, tailPreviewChars: null },
      },
      '[#3 compaction]\nThe history was compacted here for the model; the entries above are shown in full.\n',
    ],
    [
      'a send mark is not shown',
      {
        kind: 'tool_sent',
        content: { callId: 'c1', startedAt: AT.toISOString() },
      },
      '',
    ],
    [
      'a platform message with the owner’s memory is not shown',
      {
        kind: 'platform_message',
        content: {
          sections: [
            { key: 'memory', text: 'The user is on leave', gone: false },
          ],
          timeZone: null,
        },
      },
      '',
    ],
  ])('%s', async (_, kindAndContent, expected) => {
    // A visible entry follows, so a history of one hidden entry has a page too.
    const next = entry(4, {
      kind: 'agent_message',
      content: { text: 'next', agentId: 'reader' },
    });

    const read = await run(historyToolOver([entry(3, kindAndContent), next]), {
      agentId: 'grandchild',
      offset: 1,
    });

    if (read.kind !== 'done') throw new Error('the history was not read');

    // Two lines stand before the history: whose it is and which lines of it the page holds.
    expect(read.text.split('\n').slice(2).join('\n')).toBe(
      `${expected}[#4 agent_message from=reader]\nnext\n`,
    );
  });
});

const OWNER = 'owner-1';

function task(taskId: string, parentId: string | null): Task {
  return {
    taskId,
    type: 'agent',
    ownerId: OWNER,
    parentId,
    rootId: 'root',
    depth: 0,
    status: 'running',
    waitReason: null,
    stepNo: 0,
    result: null,
    failure: null,
    createdAt: AT,
    updatedAt: AT,
    finishedAt: null,
    input: null,
  };
}

/** root → reader → grandchild; root → sibling. The reader reads as `reader`. */
const TREE = [
  task('root', null),
  task('reader', 'root'),
  task('sibling', 'root'),
  task('grandchild', 'reader'),
];

const CALLER = {
  agentId: 'reader',
  ownerId: OWNER,
  rootId: 'root',
} as ToolCaller;

const SETTINGS = {
  read: async () => ({
    key: 'tool_result_settings' as const,
    value: {
      storeFromChars: 50_000,
      previewChars: 2000,
      readMaxTokens: 25_000,
    },
    updatedAt: null,
  }),
};

const SILENT = createLogger({ sinks: [], minLevel: 'error' });

const tasks = { listTree: async () => TREE };

/** `read_agent_history` with the grandchild's history of `entries`. */
function historyToolOver(entries: HistoryEntry[]): OutsideAgentTool<unknown> {
  return createReadAgentHistoryTool({
    tasks,
    settingsRows: SETTINGS,
    history: {
      after: async (agentId) => {
        // The history of an agent that is not the reader's descendant is never read.
        if (agentId !== 'grandchild') throw new Error(`read ${agentId}`);

        return entries;
      },
    },
  }) as OutsideAgentTool<unknown>;
}

const historyTool = historyToolOver([
  entry(1, {
    kind: 'agent_message',
    content: { text: 'go', agentId: 'reader' },
  }),
]);

/** Every session, of the reader's tree and of the same owner, holds a stored result under `c1`. */
const [readResultTool] = createToolResultTools({
  tasks,
  settingsRows: SETTINGS,
  toolResultRows: {
    findForRun: async () => ({ text: 'stored line' }),
  } as unknown as ToolResultsRepository,
});

function run(
  tool: OutsideAgentTool<unknown>,
  args: unknown,
): ReturnType<OutsideAgentTool<unknown>['execute']> {
  return tool.execute({
    args,
    caller: CALLER,
    callId: 'reader-call',
    signal: new AbortController().signal,
    logger: SILENT,
    guard: async () => {
      throw new Error('a read writes nothing');
    },
    toEnd: false,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
  });
}

// only a descendant of the reader is read; the parent, a
// sibling and a missing agent answer the same refusal, and a stored result of a non-descendant as a missing one.
describe('an agent reads only its descendants', () => {
  it.each<[string, OutsideAgentTool<unknown>, unknown, Partial<ToolRunResult>]>(
    [
      [
        'the history of a grandchild',
        historyTool,
        { agentId: 'grandchild', offset: 1 },
        {
          kind: 'done',
          outcome: 'success',
          text:
            '[history of agent grandchild; read its stored results with read_tool_result and search_tool_result ' +
            'with agentId "grandchild".]\n[lines 1-2 of 2: end of the text.]\n[#1 agent_message from=reader]\ngo\n',
        },
      ],
      [
        'the history of a sibling',
        historyTool,
        { agentId: 'sibling', offset: 1 },
        { kind: 'refused', reason: 'unknown_agent' },
      ],
      [
        'the history of a missing agent',
        historyTool,
        { agentId: 'nobody', offset: 1 },
        { kind: 'refused', reason: 'unknown_agent' },
      ],
      [
        "a grandchild's stored result",
        readResultTool as OutsideAgentTool<unknown>,
        { callId: 'c1', agentId: 'grandchild', offset: 1 },
        {
          kind: 'done',
          outcome: 'success',
          text: '[lines 1-1 of 1: end of the text.]\nstored line',
        },
      ],
      [
        "a sibling's stored result",
        readResultTool as OutsideAgentTool<unknown>,
        { callId: 'c1', agentId: 'sibling', offset: 1 },
        { kind: 'done', outcome: 'tool_error', text: 'result not found' },
      ],
    ],
  )('%s', async (_, tool, args, expected) => {
    expect(await run(tool, args)).toEqual(expected);
  });
});
