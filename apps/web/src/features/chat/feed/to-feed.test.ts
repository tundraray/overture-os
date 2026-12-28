import type {
  AgentNode,
  FileSummary,
  Form,
  HistoryEntry,
} from '@overture-os/contracts';
import type { ThreadMessageLike } from '@assistant-ui/react';
import { describe, expect, it } from 'vitest';

import { feedMessages } from '@/test/feed-messages';
import {
  agentPageView,
  fixtureTime,
  historyEntry,
} from '@overture-os/contracts/testing';
import {
  agentContent,
  agentNode,
  backgroundScript,
  confirmation,
  conversationView,
  fixtureId,
  pendingMessage,
  recordConfirmation,
  threadSummary,
} from '@/test/fixtures';

import {
  applyDraftPart,
  chatMessages,
  isOwnTextMessage,
  draftAfterRead,
  reasoningTimesAfterRead,
  type Draft,
  type DraftPart,
} from '@overture-os/client';
import {
  arrivingTextOf,
  canFork,
  documentCardOf,
  feedViewOf,
  launchNodesOf,
  newDividerSeq,
  scheduleCardOf,
  orderAgents,
  statusOf,
  taskCardOf,
  trayEntries,
  waitingDecisions,
  type FeedMessageMeta,
  type ToolCallArtifact,
  type OptimisticEntry,
  type ToolCallOf,
  type AnswerRefusedPartData,
  type DocumentPartData,
  type EventPartData,
  type TrainingCardPartData,
  type TrainingRoundPartData,
  type TestRunCardPartData,
} from './to-feed';

type Part = Exclude<ThreadMessageLike['content'], string>[number];

const partsOf = (message: ThreadMessageLike): readonly Part[] =>
  typeof message.content === 'string' ? [] : message.content;

/**
 * A part as the summary names it: `text~` an intermediate text, `tool:<name>#<callId>` (`[file:<name>]` after it when
 * the call's details carry a file), `source:<callId>:<number>`, `file:<name>`, `data-document@<stepSeq>` a document in a step's subagent block,
 * `data-test-run-card:rounds-<numbers>` a test run card with its rounds, else the part's type.
 */
function mark(part: Part): string {
  switch (part.type) {
    case 'text':
      return 'intermediate' in part ? 'text~' : 'text';
    case 'tool-call': {
      const { file } = part.artifact as ToolCallArtifact;
      return `tool:${part.toolName}#${part.toolCallId}${file === undefined ? '' : `[file:${file.name}]`}`;
    }
    case 'source':
      return `source:${part.id}`;
    case 'file':
      return `file:${part.filename ?? ''}`;
    case 'data-document': {
      const { stepSeq } = part.data as DocumentPartData;
      return stepSeq === undefined ? part.type : `${part.type}@${stepSeq}`;
    }
    case 'data-answer-refused':
      return `${part.type}:${(part.data as AnswerRefusedPartData).missingReport}`;
    case 'data-test-run-card': {
      const { rounds } = part.data as TestRunCardPartData;
      return `${part.type}:rounds-${rounds.map((round) => round.number).join()}`;
    }
    default:
      return part.type;
  }
}

/** Each message as `id(status)` with its parts; a complete message has no status. */
function summary(messages: readonly ThreadMessageLike[]): string[] {
  return messages.map((message) => {
    const status = message.status?.type ?? 'complete';
    const id = status === 'complete' ? message.id : `${message.id}(${status})`;
    return [id, ...partsOf(message).map(mark)].join(' ');
  });
}

const task = historyEntry({ kind: 'task', seq: 1 });

/** A user's `task` or `user_message` at `seq`, sent at `sentAt` seconds. */
function message(
  kind: 'task' | 'user_message',
  seq: number,
  sentAt: number,
): HistoryEntry {
  return historyEntry({
    kind,
    seq,
    content: { sentAt: fixtureTime(sentAt) },
  });
}

/**
 * A model answer at `seq` with calls `callId` or `callId:tool` (an MCP search by default), its first piece at
 * `firstTokenAt` seconds when given.
 */
function turnAnswer(
  seq: number,
  calls: readonly string[] = [],
  firstTokenAt?: number,
): HistoryEntry {
  return historyEntry({
    kind: 'model_answer',
    seq,
    content: {
      text: 'Reply [1]',
      firstTokenAt:
        firstTokenAt === undefined ? null : fixtureTime(firstTokenAt),
      toolCalls: calls.map((call) => {
        const [callId, tool] = call.split(':');
        return {
          callId,
          tool: tool ?? 'find_runbooks',
          server: tool === undefined ? 'docs' : null,
          args: {},
          state: 'done' as const,
        };
      }),
    },
  });
}

/** The result of call `callId` at `seq` with its sources `[number, title]` and its file. */
function sourced(
  seq: number,
  callId: string,
  sources: ReadonlyArray<[number: number, title: string]>,
  file: FileSummary | null = null,
): HistoryEntry {
  return historyEntry({
    kind: 'tool_result',
    seq,
    content: {
      callId,
      file,
      sources: sources.map(([number, title]) => ({
        number,
        title,
        url: `https://docs.example/${number}`,
      })),
    },
  });
}

it('binds a reply in the desktop feed to the latest preceding source in its turn', () => {
  const view = conversationView({
    entries: [
      task,
      turnAnswer(2, ['first']),
      sourced(3, 'first', [[1, 'Old handbook']]),
      turnAnswer(4, ['second']),
      sourced(5, 'second', [[1, 'Updated handbook']]),
      turnAnswer(6),
      message('user_message', 7, 7),
      turnAnswer(8),
    ],
  });
  const titles = chatMessages(view, null).flatMap((row) =>
    row.role === 'assistant' ? [row.sources.map((source) => source.title)] : [],
  );
  expect(titles).toEqual([[], ['Old handbook'], ['Updated handbook'], []]);
});

it('replaces live reasoning with the stored step and keeps the answer text separate', () => {
  const draft: Draft = {
    generationId: 'generation',
    reasoning: 'Reading the summary.',
    reasoningAt: 1000,
    text: 'Four runs.',
    textAt: 2250,
    calls: [],
  };
  const entry = historyEntry({
    kind: 'model_answer',
    seq: 2,
    content: {
      generationId: draft.generationId,
      reasoning: draft.reasoning,
      text: draft.text,
    },
  });
  const live = chatMessages(conversationView({ entries: [task] }), draft);
  const stored = chatMessages(
    conversationView({ entries: [task, entry] }),
    null,
    new Map([[2, { startedAt: 1000, completedAt: 2250 }]]),
  );
  for (const stage of [live, stored]) {
    expect(
      stage.flatMap((row) =>
        row.role === 'user' ? [] : [[row.role, row.text]],
      ),
    ).toEqual([
      ['reasoning', 'Reading the summary.'],
      ['assistant', 'Four runs.'],
    ]);
    const reasoning = stage.find((row) => row.role === 'reasoning');
    expect(reasoning?.timing).toEqual({ startedAt: 1000, completedAt: 2250 });
  }
});

const seconds = (ms: number): number =>
  (ms - Date.parse(fixtureTime(0))) / 1000;

/** A built-in call with `args` that succeeded with `result`, as its part carries it. */
const succeeded = (
  args: Record<string, unknown>,
  result: string,
): ToolCallOf => ({
  toolName: 'tool',
  args,
  result,
  artifact: { server: null, outcome: 'success' },
});

/** A model answer at `seq` with text and finished calls `calls` (callId, tool, the agents a launch started). */
function answer(
  seq: number,
  calls: ReadonlyArray<
    [callId: string, tool: string, agentIds?: readonly string[]]
  > = [],
): HistoryEntry {
  return historyEntry({
    kind: 'model_answer',
    seq,
    content: {
      text: 'Reply',
      toolCalls: calls.map(([callId, tool, agentIds]) => ({
        callId,
        tool,
        server: null,
        args: {},
        state: 'done' as const,
        ...(agentIds === undefined ? {} : { agentIds: [...agentIds] }),
      })),
    },
  });
}

function result(
  seq: number,
  callId: string,
  tool: string,
  outcome: 'success' | 'refused' | 'rejected',
): HistoryEntry {
  return historyEntry({
    kind: 'tool_result',
    seq,
    content: {
      callId,
      tool,
      server: null,
      outcome,
      refusalReason: outcome === 'refused' ? 'depth_limit' : null,
    },
  });
}

/** The report `text` of agent `a1` at `seq`, naming notepad document 7 when `document`. */
const report = (seq: number, document: boolean, text = 'Done'): HistoryEntry =>
  historyEntry({
    kind: 'child_report',
    seq,
    content: {
      agentId: 'a1',
      text,
      document: document ? { id: 7, title: 'Findings' } : null,
    },
  });

const event = (
  seq: number,
  name: Extract<HistoryEntry, { kind: 'event' }>['content']['event'],
  reason: string | null = null,
): HistoryEntry =>
  historyEntry({ kind: 'event', seq, content: { event: name, reason } });

/** The form of the chat's `ask_user` call: one step with options. */
const ASKED = {
  title: 'Review scope',
  steps: [
    {
      kind: 'choice',
      id: 'service',
      header: 'Service',
      question: 'Which service should I review?',
      options: [
        { label: 'payments', description: 'Checkout desk' },
        { label: 'checkout', description: 'Cart' },
      ],
      multiSelect: false,
      allowOther: true,
    },
  ],
} satisfies Form;
const askAnswer = (seq: number, callId: string): HistoryEntry =>
  historyEntry({
    kind: 'model_answer',
    seq,
    content: {
      text: 'Reply',
      toolCalls: [
        {
          callId,
          tool: 'ask_user',
          server: null,
          args: ASKED,
          state: 'done' as const,
        },
      ],
    },
  });
const questionCard = (agentId: string) =>
  confirmation({
    decisionId: 'q1',
    agentId,
    kind: 'agents.question',
    tool: 'ask_user',
    server: null,
    args: ASKED,
    content: ASKED,
    createdAt: fixtureTime(2.5),
  });
/** The chat's decision on its `create_ticket` call: open, or approved and closed. */
const ticketDecision = (open: boolean) =>
  confirmation({
    decisionId: 'd1',
    agentId: 'root',
    tool: 'create_ticket',
    server: null,
    createdAt: fixtureTime(2.5),
    ...(open
      ? {}
      : {
          status: 'resolved',
          resolution: { approve: true, args: {} },
          resolvedAt: fixtureTime(2.6),
        }),
  });

const notice: HistoryEntry = {
  seq: 2,
  kind: 'notice',
  createdAt: fixtureTime(2),
  content: { text: 'Note for the model' },
};
const goOnNotice = (seq: number): HistoryEntry => ({
  ...notice,
  seq,
  content: { text: 'Go on', goesOn: true },
});
/** A refusal for want of the final subagent's completed report: the line names it from `missingReport`. */
const reportNotice: HistoryEntry = {
  seq: 6,
  kind: 'notice',
  createdAt: fixtureTime(6),
  content: {
    text: 'You cannot finish: there is no report of subagent "other" yet.',
    missingReport: 'answer',
  },
};
const compaction: HistoryEntry = {
  seq: 3,
  kind: 'compaction',
  createdAt: fixtureTime(3),
  content: { summary: 'Summary', throughSeq: 2, tailPreviewChars: null },
};

const fileSummary = (n: number, name: string): FileSummary => ({
  id: fixtureId(n),
  name,
  mediaType: 'application/octet-stream',
  kind: 'other',
  size: 1024,
});

const sentLocally: OptimisticEntry = {
  localId: 'o1',
  text: 'And attach the links',
  files: 0,
  attached: [],
  waiting: false,
  place: 'feed',
  messageId: 'm1',
  first: false,
  createdAt: fixtureTime(9),
};

/** A draft with only the answer's text, as a text part at offset 0 makes it. */
const answerDraft = (text: string): Draft => ({
  text,
  reasoning: '',
  generationId: 'generation-1',
  textAt: 0,
  reasoningAt: null,
  calls: [],
});

/** A draft with only tool calls being written: `[callId, tool, args]`, each started at 5. */
const callDraft = (
  ...calls: ReadonlyArray<[callId: string, tool: string, args: string]>
): Draft => ({
  text: '',
  reasoning: '',
  generationId: 'generation-1',
  textAt: null,
  reasoningAt: null,
  calls: calls.map(([callId, tool, args]) => ({ callId, tool, args, at: 5 })),
});

it('replaces a live notepad card with its saved id and leaves agent feeds as tool calls', () => {
  const draft = callDraft([
    'new',
    'notepad_create',
    '{"title":"Plan","text":"First',
  ]);
  const view = conversationView({ entries: [task] });
  expect(chatMessages(view, draft).at(-1)).toMatchObject({
    role: 'document',
    id: 'new',
    document: { documentId: null, title: 'Plan', text: 'First' },
  });
  const entries = [
    task,
    answer(2, [['new', 'notepad_create']]),
    historyEntry({
      kind: 'tool_result',
      seq: 3,
      content: {
        callId: 'new',
        tool: 'notepad_create',
        server: null,
        outcome: 'success',
        text: 'Document 12: Plan',
      },
    }),
  ];
  expect(
    chatMessages(conversationView({ entries }), null).at(-1),
  ).toMatchObject({
    role: 'document',
    id: 'new',
    document: { documentId: 12, title: 'Plan', inherited: false },
  });
  expect(chatMessages(agentPageView({ entries }), null).at(-1)).toMatchObject({
    role: 'tool',
    id: 'new',
  });
});

it('places a reported document with the launching answer or at the report outside the history window', () => {
  const launches = answer(2, [['launch', 'launch_subagent', ['a1']]]);
  const entries = [task, launches, turnAnswer(3), report(4, true)];
  const rows = chatMessages(conversationView({ entries }), null);
  expect(rows.map((row) => row.role)).toEqual([
    'user',
    'assistant',
    'tool',
    'document',
    'assistant',
  ]);
  expect(
    chatMessages(conversationView({ entries: entries.slice(2) }), null).at(-1),
  ).toMatchObject({
    role: 'document',
    document: { documentId: 7, title: 'Findings' },
  });
});

/** The chat of a conversation whose root works; `agent_limit` — it waits for a place. */
const workingChat = (waitReason: 'agent_limit' | null = null) => ({
  status: 'working' as const,
  failureReason: null,
  rootAgentId: 'root',
  model: 'claude-haiku-4-5',
  reasoning: 'off' as const,
  retryable: false,
  compactable: false,
  waitReason,
  contextTokens: null,
  compactionThreshold: 180_000,
  costUsd: 0,
});

/** The first test run of a trainer's conversation: round 1 started by call `c1`. */
const testRunTraining = {
  agentId: fixtureId(1),
  trainingId: fixtureId(2),
  isRoot: true,
  testRun: true,
  run: {
    phase: 'working' as const,
    status: 'running' as const,
    capped: false,
    step: null,
    agent: null,
    rounds: [
      { startCallId: 'c1', passed: null, total: null, requested: false },
    ],
    taken: null,
  },
  closedReason: null,
  agentName: 'Payments',
  round: 1,
};

describe('the feed build', () => {
  // chat-aui-model KD-1, KD-2, KD-5, DC-1, Invariants 1, 2, AC-01.1, AC-01.2, AC-01.6, AC-02.1, AC-02.2, AC-03.3,
  // AC-08.1, AC-08.2 (the rule): one message per turn, its parts in entry order with each call's results right after
  // the call, the waiting call under the chain; and the tray. Catches a card message between a turn's opening message
  // and its answer, a message of the user that does not split the turn, a result away from its call, a waiting call
  // left in the chain or not back in place, and a failed turn that is not `incomplete`.
  it.each<{
    name: string;
    view: ReturnType<typeof conversationView>;
    draft?: Draft;
    optimistic?: OptimisticEntry[];
    feed: string[];
    tray?: string[];
    /** The data of the last turn's message: its entries and its final answer. */
    turn?: { seqs: number[]; answerSeq: number | null };
  }>([
    {
      name: 'a turn is one message: the text before a call is intermediate, the final answer last',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          answer(4),
        ],
      }),
      feed: ['seq-1', 'turn-1 text~ tool:create_ticket#c1 text'],
      turn: { seqs: [2, 3, 4], answerSeq: 4 },
    },
    {
      // improvements KD-3: a turn without an answer without calls has no boundary for a branch.
      name: 'a turn not ended yet has no final answer',
      view: conversationView({
        entries: [task, answer(2, [['c1', 'create_ticket']])],
      }),
      feed: ['seq-1', 'turn-1 text~ tool:create_ticket#c1'],
      turn: { seqs: [2], answerSeq: null },
    },
    {
      // DC-1: the message mid-turn stands in its place; each half has its own chain.
      name: "a user's message mid-turn splits the turn into two messages",
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          message('user_message', 4, 3.5),
          answer(5),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:create_ticket#c1',
        'seq-4',
        'turn-4 text',
      ],
    },
    {
      // KD-5, KD-6: sources and the file `save_file` saved stand right after their own call — not at the end of the
      // turn; a file another call returned is only in that call's details, no part of the chain.
      name: "a call's sources and saved file stand right after it; a returned file stays in the call",
      view: conversationView({
        entries: [
          task,
          turnAnswer(2, ['c1', 'c2:save_file']),
          sourced(
            3,
            'c1',
            [
              [1, 'A'],
              [2, 'B'],
            ],
            fileSummary(1, 'diagram.png'),
          ),
          sourced(4, 'c2', [], fileSummary(2, 'errors.csv')),
          turnAnswer(5),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:find_runbooks#c1[file:diagram.png] source:c1:1 source:c1:2 tool:save_file#c2 file:errors.csv text',
      ],
    },
    {
      // KD-3, KD-5, KD-9, TL-04: a launch call is drawn; the document of its agent's report stands after it in the
      // step's block, and the report itself draws nothing — the block shows it as a handoff; the answer the report woke
      // stays in the turn.
      name: "a launch call is drawn and its agent's report document stands after it in its step's block",
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'start_agent', ['a1']]]),
          result(3, 'c1', 'start_agent', 'success'),
          answer(4),
          report(5, true),
          answer(6),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:start_agent#c1 data-document@2 text text',
      ],
    },
    {
      // KD-5, TL-05: the documents of a step's launches follow its last launch call, so the step's launches stay one
      // subagent block.
      name: "a step's report documents stand after its last launch call",
      view: conversationView({
        entries: [
          task,
          answer(2, [
            ['c1', 'start_agent', ['a1']],
            ['c2', 'start_agent', ['a2']],
          ]),
          result(3, 'c1', 'start_agent', 'success'),
          result(4, 'c2', 'start_agent', 'success'),
          answer(5),
          report(6, true),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:start_agent#c1 tool:start_agent#c2 data-document@2 text',
      ],
    },
    {
      name: 'a report whose launch call lies above the window draws only its document, in its turn',
      view: conversationView({
        hasOlder: true,
        entries: [report(5, true), answer(6)],
      }),
      feed: ['turn-5 data-document text'],
    },
    {
      name: 'a report without a document whose launch call lies above the window draws nothing',
      view: conversationView({
        hasOlder: true,
        entries: [report(5, false), answer(6)],
      }),
      feed: ['turn-5 text'],
    },
    {
      // AC-08.2: the test run card stands right after the call that started its round.
      name: 'a test run card stands after the call that started its round',
      view: conversationView({
        training: testRunTraining,
        entries: [
          task,
          answer(2, [
            ['c1', 'create_agent'],
            ['c2', 'create_ticket'],
          ]),
          result(3, 'c1', 'create_agent', 'success'),
          result(4, 'c2', 'create_ticket', 'success'),
          answer(5),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:create_agent#c1 data-test-run-card:rounds-1 tool:create_ticket#c2 text',
      ],
    },
    {
      name: "the chat that started a test run holds one card with all its rounds, after the trainer's launch",
      view: conversationView({
        training: {
          ...testRunTraining,
          isRoot: false,
          run: {
            ...testRunTraining.run,
            rounds: [
              { startCallId: 't1', passed: 1, total: 2, requested: false },
              { startCallId: 't2', passed: null, total: null, requested: true },
            ],
          },
        },
        entries: [
          task,
          answer(2, [['c1', 'start_trainer', [testRunTraining.trainingId]]]),
          result(3, 'c1', 'start_trainer', 'success'),
          answer(4),
          message('user_message', 5, 4.5),
          answer(6, [['c2', 'message_agent']]),
          result(7, 'c2', 'message_agent', 'success'),
          answer(8),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:start_trainer#c1 data-test-run-card:rounds-1,2 text',
        'seq-5',
        'turn-5 text~ tool:message_agent#c2 text',
      ],
    },
    {
      // AC-02.1: the waiting call stands under the chain, after the steps that came after it.
      name: 'a call waiting for its decision stands under the chain; no decision is drawn',
      view: conversationView({
        entries: [
          task,
          answer(2, [
            ['c1', 'create_ticket'],
            ['c2', 'find_runbooks'],
          ]),
          result(3, 'c2', 'find_runbooks', 'success'),
        ],
        decisions: [ticketDecision(true)],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:find_runbooks#c2 tool:create_ticket#c1',
      ],
    },
    {
      // AC-02.2: once the decision is closed the call is back in its place.
      name: 'a call whose decision is closed is back in its place',
      view: conversationView({
        entries: [
          task,
          answer(2, [
            ['c1', 'create_ticket'],
            ['c2', 'find_runbooks'],
          ]),
          result(3, 'c2', 'find_runbooks', 'success'),
        ],
        decisions: [ticketDecision(false)],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:create_ticket#c1 tool:find_runbooks#c2',
      ],
    },
    {
      // feed-widgets AC-05.1: the question card waits in the stack, its call keeps the row in the feed.
      name: 'an ask_user call keeps its row while its question card waits',
      view: conversationView({
        entries: [task, askAnswer(2, 'c1')],
        decisions: [questionCard('root')],
      }),
      feed: ['seq-1', 'turn-1 text~ tool:ask_user#c1'],
    },
    {
      // AC-01.6: the chat's failure is the turn's error, not a message of its own.
      name: "a turn the chat's failure ended is incomplete",
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          event(4, 'failed', 'provider_unavailable'),
        ],
      }),
      feed: ['seq-1', 'turn-1(incomplete) text~ tool:create_ticket#c1'],
    },
    {
      name: 'an interrupt ends its turn as its last line; an event between turns is a message of its own',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          event(4, 'interrupted'),
          event(5, 'continued'),
          message('user_message', 6, 5.5),
          answer(7),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:create_ticket#c1 data-event',
        'seq-5 data-event',
        'seq-6',
        'turn-6 text',
      ],
    },
    {
      name: 'notice and compaction stay out of the feed',
      view: conversationView({
        entries: [task, notice, compaction, answer(4)],
      }),
      feed: ['seq-1', 'turn-1 text'],
    },
    {
      name: 'the parts of a cut-off answer stay in the final answer whatever calls they came with, a later step does not',
      view: conversationView({
        entries: [
          task,
          answer(2),
          goOnNotice(3),
          answer(4),
          goOnNotice(5),
          answer(6, [['c1', 'create_ticket']]),
          result(7, 'c1', 'create_ticket', 'success'),
          answer(8, [['c2', 'create_ticket']]),
          result(9, 'c2', 'create_ticket', 'success'),
          answer(10),
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 tool:create_ticket#c1 text~ tool:create_ticket#c2 text text text text',
      ],
    },
    {
      name: 'the rest of a cut-off answer being written stays in the final answer while its call is written',
      view: conversationView({
        chat: workingChat(),
        entries: [task, answer(2), goOnNotice(3)],
      }),
      draft: {
        ...answerDraft('Rest'),
        calls: callDraft(['c1', 'create_ticket', '{}']).calls,
      },
      feed: ['seq-1', 'turn-1(running) tool:create_ticket#c1 text text'],
    },
    {
      // uxrd.md MC-15, deep-agents AC-05.1: the refusal for a lacking final report names the subagent from the entry.
      name: 'a notice over a lacking final report is a step of its turn, also after its answer',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          reportNotice,
          answer(7),
          { ...reportNotice, seq: 8, createdAt: fixtureTime(8) },
        ],
      }),
      feed: [
        'seq-1',
        'turn-1 text~ tool:create_ticket#c1 data-answer-refused:answer data-answer-refused:answer text',
      ],
    },
    {
      // Owner 2026-12-13: an answer without calls does not end the turn; the texts after the last call are one answer,
      // last, and the reasoning and the line between them stand in the chain above it.
      name: 'an answer without calls, a notice, then reasoning and text: one message with its final texts last',
      view: conversationView({
        entries: [
          task,
          answer(2),
          { ...reportNotice, seq: 3, createdAt: fixtureTime(3) },
          historyEntry({
            kind: 'model_answer',
            seq: 4,
            content: { text: 'Reply', reasoning: 'Check', toolCalls: [] },
          }),
        ],
      }),
      feed: ['seq-1', 'turn-1 data-answer-refused:answer reasoning text text'],
      turn: { seqs: [2, 3, 4], answerSeq: 4 },
    },
    {
      name: 'the text of an answer without calls that a later call follows is a step of the chain',
      view: conversationView({
        entries: [
          task,
          answer(2),
          answer(3, [['c1', 'create_ticket']]),
          result(4, 'c1', 'create_ticket', 'success'),
          answer(5),
        ],
      }),
      feed: ['seq-1', 'turn-1 text~ text~ tool:create_ticket#c1 text'],
      turn: { seqs: [2, 3, 4, 5], answerSeq: 5 },
    },
    {
      // KD-1: a window that begins inside a turn draws it from its first entry in the window.
      name: 'a window that begins inside a turn',
      view: conversationView({
        hasOlder: true,
        entries: [
          answer(50, [['c1', 'create_ticket']]),
          result(51, 'c1', 'create_ticket', 'success'),
          message('user_message', 52, 51.5),
          answer(53),
        ],
      }),
      feed: ['turn-50 text~ tool:create_ticket#c1', 'seq-52', 'turn-52 text'],
    },
    {
      // KD-1, KD-2, AC-01.3: the step being written ends the open turn, which runs while the chat works.
      name: 'the draft ends the open turn, which is running',
      view: conversationView({
        chat: workingChat(),
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
        ],
      }),
      draft: answerDraft('Writing the answer'),
      feed: ['seq-1', 'turn-1(running) text~ tool:create_ticket#c1 text'],
    },
    {
      name: 'the draft of a turn whose opening entry is not read yet is its own message, last; a queued feed entry stays out of the tray',
      view: conversationView({
        chat: workingChat(),
        entries: [task, answer(2)],
        pending: [
          pendingMessage({ messageId: 'm1', text: 'And attach the links' }),
          pendingMessage({ messageId: 'm2', text: 'One more' }),
        ],
      }),
      draft: answerDraft('Writing the answer'),
      optimistic: [sentLocally],
      feed: ['seq-1', 'turn-1 text', 'local-o1', 'draft text'],
      tray: ['m2'],
    },
    {
      // A call shows while the model writes its arguments, as a call of the turn, not as its reasoning.
      name: 'a draft of reasoning and calls ends the open turn with the calls being written',
      view: conversationView({
        chat: workingChat(),
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
        ],
      }),
      draft: {
        ...callDraft(
          ['c8', 'create_app', '{"name":"Err'],
          ['c9', 'find_runbooks', ''],
        ),
        reasoning: 'Build it',
        reasoningAt: 4,
      },
      feed: [
        'seq-1',
        'turn-1(running) text~ tool:create_ticket#c1 reasoning tool:create_app#c8 tool:find_runbooks#c9',
      ],
    },
    {
      // turn-context KD-5, AC-11.1: the root waiting for a place shows the queued row at the end of the feed.
      name: 'the root queued at the limit without a draft ends the feed with the queued row',
      view: conversationView({
        chat: workingChat('agent_limit'),
        entries: [task, answer(2)],
      }),
      feed: ['seq-1', 'turn-1 text', 'queued data-queued'],
    },
    {
      // turn-context KD-5, AC-11.3: once the answer is being written the queued row is gone.
      name: 'a draft replaces the queued row',
      view: conversationView({
        chat: workingChat('agent_limit'),
        entries: [task, answer(2)],
      }),
      draft: answerDraft('Writing the answer'),
      feed: ['seq-1', 'turn-1 text', 'draft text'],
    },
  ])(
    'the feed draws one message per turn: $name',
    ({ view, draft = null, optimistic = [], feed, tray = [], turn }) => {
      const feedView = feedViewOf(view);
      const messages = feedMessages(feedView, draft, optimistic);

      expect(summary(messages)).toEqual(feed);
      if (turn !== undefined) {
        const custom = messages.findLast(
          (m) => m.id?.startsWith('turn-') === true,
        )?.metadata?.custom as FeedMessageMeta | undefined;
        expect(
          custom?.kind === 'answer'
            ? { seqs: custom.seqs, answerSeq: custom.answerSeq }
            : null,
        ).toEqual(turn);
      }
      expect(
        trayEntries(feedView, optimistic).entries.map((entry) => entry.id),
      ).toEqual(tray);
    },
  );

  // conversation-files DC-10, CF-06, AC-01.4: a tray entry of the user's message with files names their count, and a
  // message without text is the count only. Catches a tray line that drops the files and leaves an empty entry.
  it.each([
    {
      name: 'a message waiting in the tab for its files',
      pending: [],
      optimistic: [
        {
          ...sentLocally,
          text: 'Check the logs',
          files: 2,
          waiting: true,
          place: 'tray' as const,
          messageId: null,
        },
      ],
      tray: [{ text: 'Check the logs', files: 2 }],
    },
    {
      name: 'a message queued on the server with files and no text',
      pending: [
        pendingMessage({
          messageId: 'm2',
          text: '',
          files: [fileSummary(1, 'a.csv'), fileSummary(2, 'b.png')],
        }),
      ],
      optimistic: [],
      tray: [{ text: '', files: 2 }],
    },
  ])(
    'trayEntries counts the files of a message: $name',
    ({ pending, optimistic, tray }) => {
      const view = feedViewOf(conversationView({ entries: [], pending }));
      expect(
        trayEntries(view, optimistic).entries.map(({ text, files }) => ({
          text,
          files,
        })),
      ).toEqual(tray);
    },
  );

  // conversation-files AC-09.1, DC-9: the files of a message ride in its metadata in their order — a user's message,
  // a subagent's task and a message the server accepted that the feed has not read yet. Catches lost or reordered files
  // and a message without text that drops out of the feed.
  it.each([
    {
      name: "a user's message without text",
      view: feedViewOf(
        conversationView({
          entries: [
            task,
            historyEntry({
              kind: 'user_message',
              seq: 2,
              content: {
                text: '',
                files: [fileSummary(1, 'a.csv'), fileSummary(2, 'b.png')],
              },
            }),
          ],
        }),
      ),
      optimistic: [],
      id: 'seq-2',
      files: ['a.csv', 'b.png'],
    },
    {
      name: "a subagent's task",
      view: feedViewOf(
        agentPageView({
          entries: [
            historyEntry({
              kind: 'task',
              seq: 1,
              content: { files: [fileSummary(3, 'logs.txt')] },
            }),
          ],
        }),
      ),
      optimistic: [],
      id: 'seq-1',
      files: ['logs.txt'],
    },
    {
      name: 'a message accepted but not read yet',
      view: feedViewOf(conversationView({ entries: [task] })),
      optimistic: [
        {
          ...sentLocally,
          text: '',
          files: 1,
          attached: [fileSummary(4, 'c.pdf')],
        },
      ],
      id: 'local-o1',
      files: ['c.pdf'],
    },
  ])(
    'the feed carries the files of $name',
    ({ view, optimistic, id, files }) => {
      const message = feedMessages(view, null, optimistic).find(
        (feedMessage) => feedMessage.id === id,
      );
      const carried = message?.metadata?.custom?.['files'] as
        FileSummary[] | undefined;
      expect(carried?.map((file) => file.name)).toEqual(files);
    },
  );

  // composer-context DC-5, DC-6, UXRD MN-03: a message's mentions as its pills show them and the tiles beside them.
  // Catches an unavailable mention that still leads to its thing, and a large snapshot's file shown as a tile.
  const outage = { kind: 'conversation' as const, id: fixtureId(7) };
  const snapshot = {
    title: 'Payment outage',
    text: null,
    fileId: fixtureId(9),
  };
  it.each([
    {
      name: 'a mention with its title leads to its thing',
      mention: {
        ...outage,
        title: 'Payment outage',
        text: 'log',
        fileId: null,
      },
      unavailable: [],
      files: [],
      pill: { ref: outage, title: 'Payment outage', unavailable: false },
      tiles: [],
    },
    {
      name: 'a mention unavailable at the send has no title',
      mention: { ...outage, title: null, text: null, fileId: null },
      unavailable: [],
      files: [],
      pill: { ref: outage, title: null, unavailable: true },
      tiles: [],
    },
    {
      name: 'a mention the user cannot open now keeps its title',
      mention: {
        ...outage,
        title: 'Payment outage',
        text: 'log',
        fileId: null,
      },
      unavailable: [{ kind: 'conversation' as const, id: fixtureId(7) }],
      files: [],
      pill: { ref: outage, title: 'Payment outage', unavailable: true },
      tiles: [],
    },
    {
      name: "a snapshot's file is no tile, an attachment is",
      mention: { ...outage, ...snapshot },
      unavailable: [],
      files: [fileSummary(9, 'snapshot.md'), fileSummary(2, 'b.png')],
      pill: { ref: outage, title: 'Payment outage', unavailable: false },
      tiles: ['b.png'],
    },
  ])(
    'the feed shows the mentions of a message: $name',
    ({ mention, unavailable, files, pill, tiles }) => {
      const view = feedViewOf(
        conversationView({
          entries: [
            task,
            historyEntry({
              kind: 'user_message',
              seq: 2,
              content: { files, mentions: [mention] },
            }),
          ],
          unavailableMentions: unavailable,
        }),
      );
      const custom = feedMessages(view).find(
        (message) => message.id === 'seq-2',
      )?.metadata?.custom;
      expect(custom?.['mentions']).toEqual([pill]);
      expect(
        (custom?.['files'] as FileSummary[]).map((file) => file.name),
      ).toEqual(tiles);
    },
  );

  // chat-aui-model FR-10, FR-12: a call that asked the user carries its decision as the library's approval gate — pending
  // while open, answered, or cancelled — paired by the call's id. Catches a waiting row paired with another call of
  // the same tool, and a call that ended unanswered still spinning as «running».
  it.each([
    {
      name: 'an open decision of the call',
      decision: { callId: 'c1', status: 'open', resolution: null },
      approval: { id: 'i1' },
    },
    {
      name: 'an approved decision',
      decision: {
        callId: 'c1',
        status: 'resolved',
        resolution: { approve: true, args: {} },
      },
      approval: { id: 'i1', approved: true },
    },
    {
      name: 'a decision cancelled by a stop',
      decision: { callId: 'c1', status: 'cancelled', resolution: null },
      approval: { id: 'i1', resolution: 'cancelled' },
    },
    {
      name: 'an open decision of another call of the same tool',
      decision: { callId: 'c0', status: 'open', resolution: null },
      approval: undefined,
    },
    {
      name: "an open decision of a subagent's call with the same id",
      decision: {
        callId: 'c1',
        status: 'open',
        resolution: null,
        agentId: 'a1',
      },
      approval: undefined,
    },
  ])('the approval of a call: $name', ({ decision, approval }) => {
    const messages = feedMessages(
      feedViewOf(
        conversationView({
          entries: [
            task,
            historyEntry({
              kind: 'model_answer',
              seq: 2,
              content: {
                text: 'Reply',
                toolCalls: [
                  {
                    callId: 'c1',
                    tool: 'set_personal_instructions',
                    server: null,
                    args: { text: 'Answer briefly.' },
                    state: 'requested' as const,
                  },
                ],
              },
            }),
          ],
          decisions: [
            confirmation({
              decisionId: 'i1',
              agentId: 'root',
              kind: 'identity.instructions',
              tool: 'set_personal_instructions',
              server: null,
              args: { text: 'Answer briefly.' },
              content: { text: 'Answer briefly.' },
              createdAt: fixtureTime(2.5),
              resolvedAt: decision.status === 'open' ? null : fixtureTime(2.6),
              ...decision,
            }),
          ],
        }),
      ),
    );
    const call = messages
      .flatMap((message) =>
        typeof message.content === 'string' ? [] : message.content,
      )
      .find((part) => part.type === 'tool-call');
    expect(call?.type === 'tool-call' ? call.approval : null).toEqual(approval);
  });

  // chat-aui-model AC-11.2, AC-12.1: the call's row shows the arguments the call ran with — the user's edit of an
  // approved request, else the model's. Catches a row that shows the text the user corrected away, and an approved
  // call the answer entry marks done before its result is read, which would read «outcome unknown» instead of running.
  it.each<{
    name: string;
    resolution: { approve: boolean; args: unknown };
    callState: 'requested' | 'done';
    args: unknown;
    state: string;
  }>([
    {
      name: 'an approval with an edit',
      resolution: { approve: true, args: { text: 'Answer in detail.' } },
      callState: 'requested',
      args: { text: 'Answer in detail.' },
      state: 'requested',
    },
    {
      name: 'a rejection',
      resolution: { approve: false, args: { text: 'Answer in detail.' } },
      callState: 'requested',
      args: { text: 'Answer briefly.' },
      state: 'requested',
    },
    {
      name: 'an approval marked done before its result is read',
      resolution: { approve: true, args: { text: 'Answer briefly.' } },
      callState: 'done',
      args: { text: 'Answer briefly.' },
      state: 'sending',
    },
  ])(
    'the call of an answered request: $name',
    ({ resolution, callState, args, state }) => {
      const messages = feedMessages(
        feedViewOf(
          conversationView({
            entries: [
              task,
              historyEntry({
                kind: 'model_answer',
                seq: 2,
                content: {
                  text: 'Reply',
                  toolCalls: [
                    {
                      callId: 'c1',
                      tool: 'set_personal_instructions',
                      server: null,
                      args: { text: 'Answer briefly.' },
                      state: callState,
                    },
                  ],
                },
              }),
            ],
            decisions: [
              confirmation({
                decisionId: 'i1',
                agentId: 'root',
                kind: 'identity.instructions',
                tool: 'set_personal_instructions',
                server: null,
                args: { text: 'Answer briefly.' },
                content: { text: 'Answer briefly.' },
                status: 'resolved',
                resolution,
                resolvedAt: fixtureTime(2.6),
              }),
            ],
          }),
        ),
      );
      const call = messages
        .flatMap((message) =>
          typeof message.content === 'string' ? [] : message.content,
        )
        .find((part) => part.type === 'tool-call');
      expect(
        call?.type === 'tool-call'
          ? {
              args: call.args,
              state: Reflect.get(Object(call.artifact), 'state'),
            }
          : null,
      ).toEqual({ args, state });
    },
  );

  // feed-widgets AC-05.4, KD-5: an approved record card's call offers "Use in chat" and "Open" by the record it saved,
  // paired by the `recordSaveOf` rule — the first call of its tool written after the decision.
  it.each<{
    name: string;
    resolution: { approve: boolean; args: unknown };
    outcome: 'success' | 'refused';
    saved: { id: string; kind: string; name: string } | null;
  }>([
    {
      name: 'a saved create carries its record',
      resolution: { approve: true, args: {} },
      outcome: 'success',
      saved: { id: fixtureId(7), kind: 'agent', name: 'Triage' },
    },
    {
      name: 'a create that did not go through carries none',
      resolution: { approve: true, args: {} },
      outcome: 'refused',
      saved: null,
    },
    {
      name: 'a rejected card pairs with no call',
      resolution: { approve: false, args: {} },
      outcome: 'success',
      saved: null,
    },
  ])('the record tool call: $name', ({ resolution, outcome, saved }) => {
    const card = recordConfirmation(
      {
        action: 'create',
        recordId: fixtureId(7),
        kind: 'agent',
        system: false,
        next: {
          name: 'Triage',
          description: 'Sorts incidents',
          content: agentContent(),
        },
        previous: null,
      },
      {
        decisionId: 'r1',
        status: 'resolved',
        resolution,
        createdAt: fixtureTime(2.2),
        resolvedAt: fixtureTime(2.4),
      },
    );
    const messages = feedMessages(
      feedViewOf(
        conversationView({
          entries: [
            task,
            answer(2, [['c1', 'create_record']]),
            result(3, 'c1', 'create_record', outcome),
          ],
          decisions: [card],
        }),
      ),
    );
    const call = messages
      .flatMap((message) =>
        typeof message.content === 'string' ? [] : message.content,
      )
      .find((part) => part.type === 'tool-call');
    expect(
      call?.type === 'tool-call'
        ? Reflect.get(Object(call.artifact), 'savedRecord')
        : undefined,
    ).toEqual(saved);
  });

  // chat-scheduling KD-1, tracker-chat KD-4 and design-extras KD-5 (AC-07.1, AC-07.5, AC-09.2): what a tool record's card
  // reads from its call. A delegated task names its agent from the result's second line, not from the call's arguments,
  // which hold only the agent's id; a refused call or a first line of another kind is no card (null: the call's row).
  it.each<{
    name: string;
    read: (call: ToolCallOf) => unknown;
    call: ToolCallOf;
    card: unknown;
  }>([
    {
      name: 'a successful manage_schedule call',
      read: scheduleCardOf,
      call: succeeded({ action: 'create' }, 'Schedule s-1: Payments summary'),
      card: {
        scheduleId: 's-1',
        name: 'Payments summary',
        action: 'create',
        accessDropped: false,
      },
    },
    {
      name: 'a successful manage_task call',
      read: taskCardOf,
      call: succeeded(
        { action: 'change' },
        'Task t-1: Alerts: prod\nChanged. Status: done.',
      ),
      card: {
        taskId: 't-1',
        title: 'Alerts: prod',
        action: 'change',
        forwarded: false,
      },
    },
    {
      name: 'a delegated task',
      read: taskCardOf,
      call: succeeded(
        { action: 'delegate', taskId: 't-1', agentId: 'a-1' },
        'Task t-1: Alerts\nDelegated to agent "Log analyst". Status: in_progress.',
      ),
      card: {
        taskId: 't-1',
        title: 'Alerts',
        action: 'delegate',
        forwarded: false,
        agent: 'Log analyst',
      },
    },
    {
      name: 'a refused manage_task call',
      read: taskCardOf,
      call: {
        ...succeeded({ action: 'change' }, 'Refused'),
        artifact: { server: null, outcome: 'refused' },
      },
      card: null,
    },
    {
      name: 'a manage_schedule result that names no schedule',
      read: scheduleCardOf,
      call: succeeded({ action: 'create' }, 'Done'),
      card: null,
    },
  ])('$name', ({ read, call, card }) => {
    expect(read(call)).toEqual(card);
  });

  // Catches: a card with an empty title or without text, a card left by a part that was cut off, and a written document
  // whose card keeps no number.
  it.each<{
    name: string;
    args: Record<string, unknown>;
    outcome: string | null;
    result?: string;
    card: unknown;
  }>([
    {
      name: 'no card before the text begins',
      args: { title: 'Plan', description: 'The pl' },
      outcome: null,
      card: null,
    },
    {
      name: 'the text written so far',
      args: { title: 'Plan', description: 'The plan', text: '# Fir' },
      outcome: null,
      card: { documentId: null, title: 'Plan', text: '# Fir' },
    },
    {
      name: 'the written document',
      args: { title: 'Plan', description: 'The plan', text: '# First' },
      outcome: 'success',
      result: 'Document 12: Plan\nSize: 7 characters, 1 lines',
      card: { documentId: 12, title: 'Plan', inherited: false },
    },
    {
      name: 'no card of an interrupted part',
      args: { title: 'Plan', description: 'The plan', text: '# Fir' },
      outcome: 'interrupted',
      card: null,
    },
  ])('a new document: $name', ({ args, outcome, result, card }) => {
    const call: ToolCallOf = {
      toolName: 'notepad_create',
      args: args as ToolCallOf['args'],
      result,
      artifact: { server: null, outcome },
    };
    expect(documentCardOf(call, 'thread')).toEqual(card);
  });

  // Catches: the text of document 12 flashing in the card of document 1, and a part shown in another document's card.
  it.each([
    ['a number that may go on', '{"document":1', 1, null],
    [
      'the text after the number',
      '{"document":12,"text":"Next st',
      12,
      'Next st',
    ],
    ['another document', '{"document":12,"text":"Next st', 1, null],
  ])('a part added to a document: %s', (_name, args, documentId, text) => {
    expect(
      arrivingTextOf(callDraft(['c1', 'notepad_append', args]), documentId),
    ).toBe(text);
  });

  // The `delta` rule, per kind (model-catalogue KD-5, AC-20.1): a part delivered twice or after a gap neither doubles
  // nor loses text, and the answer's first part keeps the reasoning before it.
  it.each<{
    name: string;
    draft: Draft | null;
    part: DraftPart extends infer P
      ? P extends unknown
        ? Omit<P, 'at'>
        : never
      : never;
    expected: Draft | null;
  }>([
    {
      name: 'offset 0 in the middle of an answer starts it anew',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 0,
        text: 'Again',
      },
      expected: {
        text: 'Again',
        reasoning: '',
        generationId: 'generation-1',
        textAt: 7,
        reasoningAt: null,
        calls: [],
      },
    },
    {
      name: 'offset equal to the length appends',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 5,
        text: ', world',
      },
      expected: answerDraft('Hello, world'),
    },
    {
      name: 'a part after a gap is dropped',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 9,
        text: 'there',
      },
      expected: answerDraft('Hello'),
    },
    {
      name: 'reasoning at offset 0 starts the draft with the reasoning',
      draft: null,
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 0,
        text: 'Check the logs',
      },
      expected: {
        text: '',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 7,
        calls: [],
      },
    },
    {
      name: "the answer's first part keeps the reasoning",
      draft: {
        text: '',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 0,
        text: 'Found',
      },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 7,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      name: 'new reasoning at offset 0 starts only the reasoning',
      draft: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 0,
        text: 'Now metrics',
      },
      expected: {
        text: 'Found',
        reasoning: 'Now metrics',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 7,
        calls: [],
      },
    },
    {
      name: 'reasoning at its own length appends while the answer has text',
      draft: {
        text: 'Found',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 5,
        text: ' the logs',
      },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      name: "reasoning after a gap in its own kind is dropped, even at the answer's length",
      draft: {
        text: 'Found it',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 8,
        text: 'logs',
      },
      expected: {
        text: 'Found it',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      // Each call's arguments gather by its id.
      name: "a new call's first part joins after the calls being written",
      draft: callDraft(['c1', 'create_app', '{"name"']),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c2',
        tool: 'edit_app',
        offset: 0,
        text: '{"app',
      },
      expected: {
        ...callDraft(['c1', 'create_app', '{"name"']),
        calls: [
          { callId: 'c1', tool: 'create_app', args: '{"name"', at: 5 },
          { callId: 'c2', tool: 'edit_app', args: '{"app', at: 7 },
        ],
      },
    },
    {
      name: "a call's part at its length appends to that call only",
      draft: callDraft(
        ['c1', 'create_app', '{"name"'],
        ['c2', 'edit_app', '{"app'],
      ),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c1',
        tool: 'create_app',
        offset: 7,
        text: ':"Errors"}',
      },
      expected: callDraft(
        ['c1', 'create_app', '{"name":"Errors"}'],
        ['c2', 'edit_app', '{"app'],
      ),
    },
    {
      name: "a call's part after a gap is dropped",
      draft: callDraft(['c1', 'create_app', '{"name"']),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c1',
        tool: 'create_app',
        offset: 12,
        text: 'rors"}',
      },
      expected: callDraft(['c1', 'create_app', '{"name"']),
    },
  ])(
    'draft parts follow the offset rule: $name',
    ({ draft, part, expected }) => {
      expect(applyDraftPart(draft, { ...part, at: 7 })).toEqual(expected);
    },
  );

  // chat-aui-model KD-6, chat-elements KD-4 / AC-14.1, AC-14.2, KD-2 / AC-16.1: the turn's time in `metadata.timing`
  // and its first task-list call. Catches a time on a turn a report woke or on an answer before an interrupt, a time
  // from the wrong start, and a second task-list call of a turn marked as the plan's place.
  it.each<{
    name: string;
    entries: HistoryEntry[];
    hasOlder?: boolean;
    turns: string[];
  }>([
    {
      name: 'a turn a message opened runs from its send through its final answer',
      entries: [
        message('task', 1, 0.5),
        turnAnswer(2, ['c1'], 1.5),
        sourced(3, 'c1', []),
        turnAnswer(4),
      ],
      turns: ['turn-1 time:0.5+1+3.5'],
    },
    {
      name: 'a turn an agent message opened is timed from it to its last answer, past a report that woke it',
      entries: [
        historyEntry({ kind: 'agent_message', seq: 1 }),
        turnAnswer(2),
        historyEntry({ kind: 'child_report', seq: 3 }),
        turnAnswer(4),
      ],
      turns: ['turn-1 time:1+-+3'],
    },
    {
      name: 'an answer an interrupt follows has no time',
      entries: [
        message('task', 1, 0.5),
        turnAnswer(2),
        event(3, 'interrupted'),
      ],
      turns: ['turn-1'],
    },
    {
      name: 'a window that starts inside a turn has no time until the next turn',
      hasOlder: true,
      entries: [
        turnAnswer(51),
        message('user_message', 52, 51.5),
        turnAnswer(53),
      ],
      turns: ['turn-51', 'turn-52 time:51.5+-+1.5'],
    },
    {
      name: "only a turn's first task-list call is the plan's place",
      entries: [
        message('task', 1, 0.5),
        turnAnswer(2, ['c1:task_create', 'c2:task_update']),
        sourced(3, 'c1', []),
        sourced(4, 'c2', []),
        turnAnswer(5, ['c3:task_update']),
        sourced(6, 'c3', []),
        turnAnswer(7),
        message('user_message', 8, 7.5),
        turnAnswer(9, ['c4:task_list']),
        sourced(10, 'c4', []),
        turnAnswer(11),
      ],
      turns: ['turn-1 plan:c1 time:0.5+-+6.5', 'turn-8 plan:c4 time:7.5+-+3.5'],
    },
  ])('the feed times the turn: $name', (row) => {
    const view = feedViewOf(
      conversationView({
        entries: row.entries,
        hasOlder: row.hasOlder ?? false,
      }),
    );
    const turns = feedMessages(view).flatMap((feedMessage) => {
      if (feedMessage.id?.startsWith('turn-') !== true) return [];
      const plan = partsOf(feedMessage).flatMap((part) =>
        part.type === 'tool-call' &&
        (part.artifact as ToolCallArtifact).firstTaskListCall === true
          ? [`plan:${part.toolCallId}`]
          : [],
      );
      const timing = feedMessage.metadata?.timing;
      const time =
        timing?.totalStreamTime === undefined
          ? []
          : [
              `time:${seconds(timing.streamStartTime)}+${timing.firstTokenTime === undefined ? '-' : timing.firstTokenTime / 1000}+${timing.totalStreamTime / 1000}`,
            ];
      return [[feedMessage.id, ...plan, ...time].join(' ')];
    });

    expect(turns).toEqual(row.turns);
  });

  // chat-aui-model KD-2, KD-4: every call carries its run — start and end from its result, a running call from its
  // answer's time — the agents it launched and their last reports (KD-5, KD-9). Catches a running call without a start
  // (no «Worked» time), a launch call that loses its agents or their order, a handoff showing an earlier report, and a
  // fork's copied launch call that names agents the fork has not (a subagent block item spinning forever).
  it.each([
    ['own conversation', null, ['c1 0-1 a2,a1,a3 a1:Final', 'c2 2- - -']],
    [
      "a fork's inherited calls launched no agents",
      { threadId: null, title: null, throughSeq: 3 },
      ['c1 0-1 - -', 'c2 2- - -'],
    ],
  ] as const)('%s', (_, forkedFrom, expected) => {
    const view = feedViewOf(
      conversationView({
        thread: threadSummary({ id: 't1', forkedFrom }),
        entries: [
          task,
          answer(2, [
            ['c1', 'task', ['a2', 'a1', 'a3']],
            ['c2', 'create_ticket'],
          ]),
          result(3, 'c1', 'task', 'success'),
          report(4, false, 'Draft'),
          report(5, false, 'Final'),
        ],
      }),
    );
    const calls = feedMessages(view)
      .flatMap(partsOf)
      .flatMap((part) => {
        if (part.type !== 'tool-call') return [];
        const { startedAt, completedAt } = part.timing ?? {};
        const { agentIds, reports } = part.artifact as ToolCallArtifact;
        const reported = reports?.map(
          ({ agentId, text }) => `${agentId}:${text}`,
        );
        return [
          `${part.toolCallId} ${startedAt === undefined ? '-' : seconds(startedAt)}-${completedAt === undefined ? '' : seconds(completedAt)} ${agentIds?.join(',') ?? '-'} ${reported?.join(',') ?? '-'}`,
        ];
      });

    expect(calls).toEqual(expected);
  });

  // KD-2: a `delta` that arrives after its stored answer was read leaves no draft behind the answer; a draft whose
  // answer or reasoning changed while the read was on the way belongs to the next step and stays (model-catalogue
  // KD-5).
  const lateDraft: Draft = {
    ...answerDraft('Note '),
    calls: callDraft(['c8', 'create_app', '{"name":"Errors"}']).calls,
  };
  it.each<{ name: string; atStart: Draft; atEnd: Draft; feed: string[] }>([
    {
      name: "a late delta or call's part after the stored answer is dropped by the next read that finds the chat idle",
      atStart: lateDraft,
      atEnd: lateDraft,
      feed: ['seq-1', 'turn-1 text'],
    },
    {
      name: 'a draft whose reasoning alone changed during the read stays',
      atStart: {
        text: '',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 3,
        calls: [],
      },
      atEnd: {
        text: '',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 3,
        calls: [],
      },
      feed: ['seq-1', 'turn-1 text', 'draft reasoning'],
    },
    {
      name: "a draft whose call's arguments alone changed during the read stays",
      atStart: callDraft(['c8', 'create_app', '{"name":"Err']),
      atEnd: callDraft(['c8', 'create_app', '{"name":"Errors"}']),
      feed: ['seq-1', 'turn-1 text', 'draft tool:create_app#c8'],
    },
  ])('the read replaces the draft: $name', ({ atStart, atEnd, feed }) => {
    const view = feedViewOf(
      conversationView({
        chat: {
          status: 'idle',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: null,
          contextTokens: null,
          compactionThreshold: 180_000,
          costUsd: 0,
        },
        entries: [task, answer(2)],
      }),
    );

    const draft = draftAfterRead({
      draftAtStart: atStart,
      draft: atEnd,
      added: [],
      status: statusOf(view),
    });

    expect(summary(feedMessages(view, draft))).toEqual(feed);
  });

  // A read that was on the way while the next model call began streaming: it brings the earlier call's answer, which
  // must not wipe the new call's draft; the answer of the draft's own call replaces it.
  it.each<{ name: string; storedGeneration: string; kept: boolean }>([
    {
      name: 'an answer of another model call keeps the draft',
      storedGeneration: 'generation-earlier',
      kept: true,
    },
    {
      name: "the answer of the draft's own model call replaces it",
      storedGeneration: 'generation-1',
      kept: false,
    },
  ])('a read with new entries: $name', ({ storedGeneration, kept }) => {
    const view = feedViewOf(conversationView({ entries: [task] }));
    const draft = answerDraft('Next answer');
    const stored = historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: { generationId: storedGeneration },
    });

    expect(
      draftAfterRead({
        draftAtStart: null,
        draft,
        added: [stored],
        status: statusOf(view),
      }),
    ).toBe(kept ? draft : null);
  });

  // chat-forms KD-5, AC-05.1, «Часть вызова в ленте»: only a successful MCP call whose result names a `ui://` widget
  // carries `mcp.app`. Catches a widget drawn over a failed call, or a call without a widget handed to the MCP App slot.
  it.each<{
    name: string;
    outcome: 'success' | 'tool_error';
    resourceUri?: string;
    app: unknown;
  }>([
    {
      name: 'a successful call with a widget',
      outcome: 'success',
      resourceUri: 'ui://tracker/ticket-card',
      app: { resourceUri: 'ui://tracker/ticket-card', serverId: 'tracker' },
    },
    {
      name: 'a failed call with a widget',
      outcome: 'tool_error',
      resourceUri: 'ui://tracker/ticket-card',
      app: undefined,
    },
    {
      name: 'a successful call without a widget',
      outcome: 'success',
      app: undefined,
    },
  ])('the feed sets mcp.app for $name', ({ outcome, resourceUri, app }) => {
    const call = { callId: 'c1', tool: 'show_ticket_card', server: 'tracker' };
    const view = feedViewOf(
      conversationView({
        entries: [
          task,
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: {
              text: '',
              toolCalls: [{ ...call, args: {}, state: 'done' as const }],
            },
          }),
          historyEntry({
            kind: 'tool_result',
            seq: 3,
            content: { ...call, outcome, refusalReason: null, resourceUri },
          }),
        ],
      }),
    );
    const parts = feedMessages(view).flatMap((message) =>
      typeof message.content === 'string' ? [] : message.content,
    );
    const part = parts.find((p) => p.type === 'tool-call');
    expect(part?.type === 'tool-call' ? part.mcp?.app : null).toEqual(app);
  });

  // trainer-continue KD-5, DC-3, AC-03.5, AC-08.4, Invariant 4, chat-aui-model KD-5, AC-08.1, AC-08.3: a card per
  // training of the read window — the first at the history's start, a message of its own; each next one right after
  // the `retrain` call that succeeded, in its turn; a training's result notice is the trainer's line — a step of the
  // open turn, else a line of its own — and its own card's result; numbers count back from `training.round`.
  describe('training cards', () => {
    const roundNotice = (seq: number, version: number): HistoryEntry => ({
      seq,
      kind: 'notice',
      createdAt: fixtureTime(seq),
      content: {
        text: `Version ${version} result`,
        trainingRound: {
          attempts: 1,
          recommended: [{ version, attempt: 1, as: ['quality'] }],
          baseVersion: 1,
          roundEnd: 'attempt_limit',
        },
      },
    });
    const ask = (seq: number): HistoryEntry =>
      historyEntry({ kind: 'user_message', seq });
    const retrain = (
      seq: number,
      outcome: 'success' | 'refused',
    ): HistoryEntry[] => [
      answer(seq, [[`r${seq}`, 'retrain']]),
      result(seq + 1, `r${seq}`, 'retrain', outcome),
    ];
    const trainingView = (
      entries: HistoryEntry[],
      {
        hasOlder = false,
        round = 1,
        agentId = fixtureId(1),
      }: { hasOlder?: boolean; round?: number; agentId?: string | null } = {},
    ) =>
      feedViewOf(
        conversationView({
          entries,
          hasOlder,
          training: {
            agentId,
            trainingId: fixtureId(2),
            isRoot: true,
            testRun: false,
            run: null,
            closedReason: null,
            agentName: 'Payments',
            round,
          },
        }),
      );
    /** Each message's id with its training cards as `card:<number>:<name>:<last>:<result version>` and result lines. */
    const cards = (view: ReturnType<typeof trainingView>) =>
      feedMessages(view).map((feedMessage) =>
        [
          feedMessage.id,
          ...partsOf(feedMessage).flatMap((part) => {
            if (part.type === 'data-training-card') {
              const data = part.data as TrainingCardPartData;
              return [
                `card:${data.number}:${data.name}:${data.last}:${data.result?.recommended[0]?.version ?? '-'}`,
              ];
            }
            if (part.type === 'data-training-round')
              return [
                `result:${(part.data as TrainingRoundPartData).result?.recommended[0]?.version ?? 'none'}`,
              ];
            return [];
          }),
        ].join(' '),
      );

    it.each<{
      name: string;
      view: ReturnType<typeof trainingView>;
      feed: string[];
    }>([
      {
        name: 'the window holds the start: the first card stands first',
        view: trainingView([task, answer(2)]),
        feed: ['training-card-start card:1:Payments:true:-', 'seq-1', 'turn-1'],
      },
      {
        name: 'the window misses the start: no first card',
        view: trainingView([answer(2)], { hasOlder: true }),
        feed: ['turn-2'],
      },
      {
        name: 'a successful retrain puts a card after its call, a refused one none; the result notice is a step and its card result',
        view: trainingView(
          [
            task,
            roundNotice(2, 2),
            ask(3),
            ...retrain(4, 'refused'),
            ask(6),
            ...retrain(7, 'success'),
            answer(9),
          ],
          { round: 2 },
        ),
        feed: [
          'training-card-start card:1:Payments:false:2',
          'seq-1',
          'turn-1 result:2',
          'seq-3',
          'turn-3',
          'seq-6',
          'turn-6 card:2:Payments:true:-',
        ],
      },
      {
        name: 'three cards number 1, 2, 3 back from training.round; the name survives the agent',
        view: trainingView(
          [
            task,
            ask(2),
            ...retrain(3, 'success'),
            ask(5),
            ...retrain(6, 'success'),
          ],
          { round: 3, agentId: null },
        ),
        feed: [
          'training-card-start card:1:Payments:false:-',
          'seq-1',
          'seq-2',
          'turn-2 card:2:Payments:false:-',
          'seq-5',
          'turn-5 card:3:Payments:true:-',
        ],
      },
      {
        name: 'a window from the middle numbers its cards from the latest, not from the window',
        view: trainingView([ask(10), ...retrain(11, 'success')], {
          hasOlder: true,
          round: 4,
        }),
        feed: ['seq-10', 'turn-10 card:4:Payments:true:-'],
      },
    ])('$name', ({ view, feed }) => {
      expect(cards(view)).toEqual(feed);
    });

    // MC-15: the line of a training that ended without a version after the trainer's answer stands under that answer,
    // outside the turn's chain.
    it('a training that ended without a version after its answer leaves a line under the answer', () => {
      const view = trainingView([
        task,
        answer(2, [['c1', 'search']]),
        result(3, 'c1', 'search', 'success'),
        answer(4),
        {
          seq: 5,
          kind: 'notice',
          createdAt: fixtureTime(5),
          content: { text: 'No version', trainingRound: null },
        },
      ]);
      expect(summary(feedMessages(view)).at(-1)).toBe(
        'turn-1 text~ tool:search#c1 text data-training-round',
      );
    });
  });
});

describe('waitingDecisions', () => {
  // feed-widgets AC-05.2, AC-05.5: the stack holds the open decisions of the whole tree in the order they were made.
  // Catches a stack that loses a subagent's decision, keeps an answered one or mixes up the order.
  it.each([
    {
      name: 'only open decisions, an answered and a cancelled one leave',
      decisions: [
        confirmation({ decisionId: 'open', createdAt: fixtureTime(3) }),
        confirmation({
          decisionId: 'answered',
          status: 'resolved',
          resolution: { approve: true, args: {} },
          createdAt: fixtureTime(1),
          resolvedAt: fixtureTime(2),
        }),
        confirmation({
          decisionId: 'stopped',
          status: 'cancelled',
          createdAt: fixtureTime(2),
        }),
      ],
      stack: ['open'],
    },
    {
      name: 'creation order, whatever the API order',
      decisions: [
        confirmation({ decisionId: 'late', createdAt: fixtureTime(5) }),
        confirmation({ decisionId: 'early', createdAt: fixtureTime(1) }),
        confirmation({ decisionId: 'middle', createdAt: fixtureTime(3) }),
      ],
      stack: ['early', 'middle', 'late'],
    },
  ])('$name', ({ decisions, stack }) => {
    const view = feedViewOf(conversationView({ decisions }));
    expect(
      waitingDecisions(view).map((decision) => decision.decisionId),
    ).toEqual(stack);
  });
});

describe('canFork', () => {
  const chat = (status: 'idle' | 'working' | 'awaiting_confirmation') => ({
    status,
    failureReason: null,
    rootAgentId: 'root',
    model: 'claude-haiku-4-5',
    reasoning: 'off' as const,
    retryable: false,
    compactable: false,
    waitReason: null,
    contextTokens: null,
    compactionThreshold: 180_000,
    costUsd: 0,
  });

  // improvements KD-3, AC-14.2, AC-09.3: the branch buttons hide exactly when the server would refuse the fork.
  it.each([
    { name: 'an idle chat', view: conversationView(), expected: true },
    {
      name: 'the root works',
      view: conversationView({ chat: chat('working') }),
      expected: false,
    },
    {
      name: 'a subagent deeper in the tree works',
      view: conversationView({
        agents: [
          agentNode({
            agentId: 'a1',
            status: 'completed',
            children: [
              agentNode({ agentId: 'a2', parentId: 'a1', status: 'working' }),
            ],
          }),
        ],
      }),
      expected: false,
    },
    {
      name: 'an agent of the tree waits for a decision',
      view: conversationView({
        agents: [agentNode({ agentId: 'a1', status: 'awaiting_confirmation' })],
      }),
      expected: false,
    },
    {
      name: 'a background script runs',
      view: conversationView({ scripts: [backgroundScript({})] }),
      expected: false,
    },
    {
      name: 'a conversation that is not a chat',
      view: conversationView({
        thread: threadSummary({ id: 't1', forkable: false }),
      }),
      expected: false,
    },
  ])('$name → $expected', ({ view, expected }) => {
    expect(canFork(feedViewOf(view))).toBe(expected);
  });
});

describe('orderAgents', () => {
  /** Each agent on its own line, the nested ones indented under their parent. */
  const lines = (nodes: readonly AgentNode[]): string[] =>
    nodes.flatMap((node) => [
      node.agentId,
      ...lines(node.children).map((line) => `  ${line}`),
    ]);

  // Catches: a finished or a nested agent missing from the tree, a waiting agent below a working one.
  it.each([
    {
      name: 'the waiting, then the working and queued, then the finished; the newest first in each group',
      agents: [
        agentNode({
          agentId: 'done-old',
          status: 'completed',
          createdAt: fixtureTime(1),
        }),
        agentNode({
          agentId: 'waits',
          status: 'awaiting_confirmation',
          createdAt: fixtureTime(2),
        }),
        agentNode({
          agentId: 'works',
          status: 'working',
          createdAt: fixtureTime(3),
        }),
        agentNode({
          agentId: 'queued',
          status: 'working',
          waitReason: 'agent_limit',
          createdAt: fixtureTime(4),
        }),
        agentNode({
          agentId: 'failed-new',
          status: 'failed',
          createdAt: fixtureTime(5),
        }),
      ],
      expected: ['waits', 'queued', 'works', 'failed-new', 'done-old'],
    },
    {
      name: 'an agent whose nested agent waits stands with the waiting; each level is ordered the same way',
      agents: [
        agentNode({
          agentId: 'works',
          status: 'working',
          createdAt: fixtureTime(9),
        }),
        agentNode({
          agentId: 'deep',
          status: 'working',
          createdAt: fixtureTime(1),
          children: [
            agentNode({
              agentId: 'sub-done',
              parentId: 'deep',
              status: 'completed',
              createdAt: fixtureTime(3),
            }),
            agentNode({
              agentId: 'sub-waits',
              parentId: 'deep',
              status: 'awaiting_confirmation',
              createdAt: fixtureTime(2),
            }),
          ],
        }),
      ],
      expected: ['deep', '  sub-waits', '  sub-done', 'works'],
    },
  ])('$name', ({ agents, expected }) => {
    expect(lines(orderAgents(agents))).toEqual(expected);
  });
});

// chat-aui-model DC-3, AC-04.5, AC-05.4, AC-05.5: the nodes a launch call's row draws, by its `agentIds` in the feed's tree;
// `none` is an agent the tree does not hold yet — the row is the call's «running» row.
describe('launchNodesOf', () => {
  const tree = [
    agentNode({
      agentId: 'deep',
      name: 'Incident review',
      children: [
        agentNode({ agentId: 'sub-1', parentId: 'deep', name: 'Logs' }),
        agentNode({ agentId: 'sub-2', parentId: 'deep', name: 'Logs' }),
      ],
    }),
    agentNode({ agentId: 'item-1', name: 'Check' }),
    agentNode({ agentId: 'item-2', name: 'Check' }),
    agentNode({ agentId: 'item-3', name: 'Check' }),
  ];

  it.each([
    [
      'an agent deeper in the tree, the second of two runs of one agent',
      ['sub-2'],
      ['sub-2'],
    ],
    ['an agent not in the tree yet', ['late'], ['none']],
    [
      'a delegation of three items keeps their order',
      ['item-3', 'item-1', 'item-2'],
      ['item-3', 'item-1', 'item-2'],
    ],
  ] as const)('%s', (_, agentIds, expected) => {
    expect(
      launchNodesOf(tree, agentIds).map((node) => node?.agentId ?? 'none'),
    ).toEqual(expected);
  });
});

describe('newDividerSeq', () => {
  const schedule = { scheduleId: 's1', name: 'Summary', manual: false };
  const ownMessage = (seq: number) =>
    historyEntry({ kind: 'user_message', seq });
  const dividerOf = (
    entries: HistoryEntry[],
    range: { afterSeq: number; throughSeq: number },
  ) =>
    newDividerSeq(
      feedMessages(feedViewOf(conversationView({ entries }))),
      range,
      null,
    );

  // improvements KD-4, AC-11.2, FR-11: the divider stands before the first unread message the user did not write.
  it.each([
    {
      name: 'before the first unread answer',
      entries: [task, answer(2), ownMessage(3), answer(4)],
      range: { afterSeq: 2, throughSeq: 4 },
      expected: 4,
    },
    {
      name: "before a schedule's message in a schedule's conversation",
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'Summary', tools: [], schedule },
        }),
        answer(2),
      ],
      range: { afterSeq: 0, throughSeq: 2 },
      expected: 1,
    },
    {
      // chat-aui-model KD-1: a turn's message holds every entry of its turn.
      name: 'before the turn whose unread entry lies inside it',
      entries: [
        task,
        answer(2, [['c1', 'create_ticket']]),
        result(3, 'c1', 'create_ticket', 'success'),
        answer(4),
      ],
      range: { afterSeq: 2, throughSeq: 4 },
      expected: 3,
    },
    {
      name: "none in the user's new conversation",
      entries: [task],
      range: { afterSeq: 0, throughSeq: 1 },
      expected: null,
    },
    {
      name: 'none for an answer that came after opening',
      entries: [task, answer(2)],
      range: { afterSeq: 0, throughSeq: 1 },
      expected: null,
    },
  ])('$name', ({ entries, range, expected }) => {
    expect(dividerOf(entries, range)).toBe(expected);
  });
});

describe('isOwnTextMessage', () => {
  const own = { tools: [], schedule: null, files: [] };
  const schedule = { scheduleId: 's1', name: 'Summary', manual: false };

  // composer-context KD-6: the arrow up and the star skip a schedule's message, a message without text and the start
  // message of a tracker task's conversation.
  it.each([
    {
      name: 'an own message with text',
      custom: { kind: 'user', ...own },
      text: 'Find the errors',
      tracked: false,
      expected: true,
    },
    {
      name: "a schedule's message",
      custom: { kind: 'user', ...own, schedule },
      text: 'Summary',
      tracked: false,
      expected: false,
    },
    {
      name: 'a message of files alone',
      custom: { kind: 'user', ...own },
      text: ' \n',
      tracked: false,
      expected: false,
    },
    {
      name: "the task of a tracker task's conversation",
      custom: { kind: 'task', ...own },
      text: 'Fix the login page',
      tracked: true,
      expected: false,
    },
    {
      name: 'the task of a conversation without a tracker task',
      custom: { kind: 'task', ...own },
      text: 'Fix the login page',
      tracked: false,
      expected: true,
    },
    {
      name: "an own message in a tracker task's conversation",
      custom: { kind: 'user', ...own },
      text: 'And the sign-up page',
      tracked: true,
      expected: true,
    },
  ])('$name', ({ custom, text, tracked, expected }) => {
    expect(isOwnTextMessage({ text, custom }, tracked)).toBe(expected);
  });
});

// turn-context KD-8: the reply error block and the QS-01 line name the model of the failed call from the `failed`
// event, never the conversation's model (the next turn's) or the agent's.
describe('a failed event carries the model of the failed call', () => {
  const failed = (reason: string, model: string | null) =>
    historyEntry({
      kind: 'event',
      seq: 2,
      content: { event: 'failed', reason, model },
    });
  it.each([
    {
      name: 'a provider failure of the root is a reply error with the event model',
      view: feedViewOf(
        conversationView({
          entries: [
            task,
            failed('provider_unavailable', 'anthropic/claude-sonnet-5-5'),
          ],
        }),
      ),
      expected: {
        error: {
          reason: 'provider_unavailable',
          model: 'anthropic/claude-sonnet-5-5',
        },
      },
    },
    {
      name: 'a quota failure is an event line with the event model',
      view: feedViewOf(
        conversationView({
          entries: [
            task,
            failed('quota_exhausted', 'anthropic/claude-sonnet-5-5'),
          ],
        }),
      ),
      expected: { line: 'anthropic/claude-sonnet-5-5' },
    },
  ])('$name', ({ view, expected }) => {
    // The failure ends the turn the task opened: its error, or its last line.
    const message = feedMessages(view).find(
      (candidate) => candidate.id === 'turn-1',
    );
    const status = message?.status;
    const part =
      message === undefined
        ? undefined
        : partsOf(message).find((each) => each.type === 'data-event');
    const line =
      part?.type === 'data-event'
        ? (part.data as EventPartData).model
        : undefined;
    expect({
      ...(status?.type === 'incomplete' && { error: status.error }),
      ...(line !== undefined && { line }),
    }).toEqual(expected);
  });
});

// chat-elements KD-4, Invariant 5, AC-14.3, AC-14.4. Catches: the live reasoning's duration lost when its stored step
//   replaces the draft, or put under the wrong answer (an answer without reasoning, a later one), or a duration shown
//   for a reasoning the feed never saw live.
describe('reasoningTimesAfterRead', () => {
  const draft = (over: Partial<Draft>): Draft => ({
    text: '',
    reasoning: 'Check',
    generationId: 'generation-1',
    textAt: null,
    reasoningAt: 1_000,
    calls: [],
    ...over,
  });
  const answer = (seq: number, reasoning: string | null): HistoryEntry =>
    historyEntry({ kind: 'model_answer', seq, content: { reasoning } });
  const kept = new Map([[2, { startedAt: 10, completedAt: 20 }]]);

  it.each([
    {
      name: 'reasoning then text: until the text, under the first new answer with reasoning',
      draft: draft({ text: 'Found', textAt: 7_000 }),
      added: [answer(5, null), answer(6, 'Check'), answer(7, 'Again')],
      expected: [
        [2, { startedAt: 10, completedAt: 20 }],
        [6, { startedAt: 1_000, completedAt: 7_000 }],
      ],
    },
    {
      name: 'reasoning without text: until the read',
      draft: draft({}),
      added: [answer(5, 'Check')],
      expected: [
        [2, { startedAt: 10, completedAt: 20 }],
        [5, { startedAt: 1_000, completedAt: 9_000 }],
      ],
    },
    {
      name: 'no reasoning seen live',
      draft: draft({ reasoning: '', reasoningAt: null, text: 'Hi', textAt: 3 }),
      added: [answer(5, 'Check')],
      expected: [[2, { startedAt: 10, completedAt: 20 }]],
    },
    {
      name: 'no new answer with reasoning',
      draft: draft({}),
      added: [answer(5, null)],
      expected: [[2, { startedAt: 10, completedAt: 20 }]],
    },
  ])('$name', ({ draft: live, added, expected }) => {
    expect([
      ...reasoningTimesAfterRead({
        times: kept,
        draft: live,
        added,
        now: 9_000,
      }),
    ]).toEqual(expected);
  });
});

// A build group of a turn is one app card on its first
// call. Catches an attempt to fix errors drawing a second card, a refusal to a non-owner drawing a card, and an unsaved
// change shown as ready.
describe('app build groups', () => {
  type AppCall = [
    callId: string,
    tool: 'create_app' | 'edit_app',
    args: Record<string, unknown>,
  ];
  const appAnswer = (seq: number, calls: readonly AppCall[]): HistoryEntry =>
    historyEntry({
      kind: 'model_answer',
      seq,
      content: {
        text: '',
        toolCalls: calls.map(([callId, tool, args]) => ({
          callId,
          tool,
          server: null,
          args,
          state: 'done' as const,
        })),
      },
    });
  /** The call's result: saved as `[appId, version]`, else refused with the reason. */
  const appResult = (
    seq: number,
    callId: string,
    outcome:
      [appId: string, version: number] | 'invalid_arguments' | 'read_only',
  ): HistoryEntry =>
    historyEntry({
      kind: 'tool_result',
      seq,
      content: {
        callId,
        server: null,
        ...(typeof outcome === 'string'
          ? { outcome: 'refused', refusalReason: outcome }
          : {
              outcome: 'success',
              refusalReason: null,
              app: { appId: outcome[0], version: outcome[1] },
            }),
      },
    });
  const create = (callId: string): AppCall => [
    callId,
    'create_app',
    { name: 'Errors' },
  ];
  const edit = (callId: string, appId: string): AppCall => [
    callId,
    'edit_app',
    { appId },
  ];
  const done = turnAnswer(20);

  it.each<{
    name: string;
    entries: HistoryEntry[];
    draft?: Draft;
    working?: boolean;
    calls: string[];
  }>([
    {
      name: 'a create retried after invalid arguments up to its success is one card',
      entries: [
        appAnswer(2, [create('c1')]),
        appResult(3, 'c1', 'invalid_arguments'),
        appAnswer(4, [create('c2')]),
        appResult(5, 'c2', ['a1', 1]),
        done,
      ],
      calls: ['c1 a1 saved v1 Errors', 'c2'],
    },
    {
      name: 'a create after a success starts another app',
      entries: [
        appAnswer(2, [create('c1')]),
        appResult(3, 'c1', ['a1', 1]),
        appAnswer(4, [create('c2')]),
        appResult(5, 'c2', ['a2', 1]),
        done,
      ],
      calls: ['c1 a1 saved v1 Errors', 'c2 a2 saved v1 Errors'],
    },
    {
      name: 'an edit of the app the turn created joins its card',
      entries: [
        appAnswer(2, [create('c1')]),
        appResult(3, 'c1', ['a1', 1]),
        appAnswer(4, [edit('c2', 'a1')]),
        appResult(5, 'c2', ['a1', 2]),
        done,
      ],
      calls: ['c1 a1 saved v2-edited Errors', 'c2'],
    },
    {
      name: 'edits of two apps are two cards',
      entries: [
        appAnswer(2, [edit('c1', 'a1'), edit('c2', 'a2')]),
        appResult(3, 'c1', ['a1', 4]),
        appResult(4, 'c2', ['a2', 2]),
        done,
      ],
      calls: ['c1 a1 saved v4-edited -', 'c2 a2 saved v2-edited -'],
    },
    {
      name: 'a group of read-only refusals has no card',
      entries: [
        appAnswer(2, [edit('c1', 'a1')]),
        appResult(3, 'c1', 'read_only'),
        appAnswer(4, [edit('c2', 'a1')]),
        appResult(5, 'c2', 'read_only'),
        done,
      ],
      calls: ['c1', 'c2'],
    },
    {
      name: 'a turn ended after invalid arguments: an edit is not saved and keeps its app, a create has no app',
      entries: [
        appAnswer(2, [edit('c1', 'a1'), create('c2')]),
        appResult(3, 'c1', 'invalid_arguments'),
        appResult(4, 'c2', 'invalid_arguments'),
        done,
      ],
      calls: ['c1 a1 not_saved - -', 'c2 - not_saved - Errors'],
    },
    {
      name: 'a turn stopped before the call answered',
      entries: [appAnswer(2, [create('c1')]), event(3, 'stopped')],
      calls: ['c1 - stopped - Errors'],
    },
    {
      name: 'a running turn whose last attempt was refused fixes errors',
      entries: [
        appAnswer(2, [create('c1')]),
        appResult(3, 'c1', 'invalid_arguments'),
      ],
      working: true,
      calls: ['c1 - fixing - Errors []'],
    },
    {
      name: 'a running turn writing the next attempt builds',
      entries: [
        appAnswer(2, [create('c1')]),
        appResult(3, 'c1', 'invalid_arguments'),
        appAnswer(4, [create('c2')]),
      ],
      working: true,
      calls: ['c1 - building - Errors []', 'c2'],
    },
    {
      // The card previews the program while the model writes it.
      name: 'a create being written builds with its program so far',
      entries: [],
      draft: callDraft([
        'c1',
        'create_app',
        '{"name":"Errors","program":"root = App(\\"Err',
      ]),
      working: true,
      calls: ['c1 - building - Errors [root = App("Err]'],
    },
    {
      name: 'an edit being written previews its patch over its app',
      entries: [],
      draft: callDraft(['c1', 'edit_app', '{"appId":"a1","patch":"b = Te']),
      working: true,
      calls: ['c1 a1 building - - [a1 + b = Te]'],
    },
  ])('$name', ({ entries, draft = null, working = false, calls }) => {
    const view = feedViewOf(
      conversationView({
        ...(working ? { chat: workingChat() } : {}),
        entries: [task, ...entries],
      }),
    );
    const drawn = feedMessages(view, draft)
      .flatMap(partsOf)
      .flatMap((part) => {
        if (part.type !== 'tool-call' || part.toolName === 'find_runbooks')
          return [];
        const card = (part.artifact as ToolCallArtifact).appBuild;
        if (card === undefined) return [part.toolCallId];
        const saved =
          card.saved === null
            ? '-'
            : `v${card.saved.version}${card.saved.edited ? '-edited' : ''}`;
        const preview =
          card.preview === null
            ? ''
            : 'program' in card.preview
              ? ` [${card.preview.program}]`
              : ` [${card.preview.appId} + ${card.preview.patch}]`;
        return [
          `${part.toolCallId} ${card.appId ?? '-'} ${card.stage} ${saved} ${card.name ?? '-'}${preview}`,
        ];
      });

    expect(drawn).toEqual(calls);
  });
});

// Catches: the chain's line and the open reasoning row following a reasoning the turn no longer stands on: the message
//   puts the chain first, so the place of a part does not tell whether a text or a call came after it.
describe('the reasoning a going turn stands on is marked running', () => {
  const reasoningDraft: Draft = {
    ...answerDraft(''),
    textAt: null,
    reasoning: 'Check',
    reasoningAt: 4,
  };
  /** A stored answer with reasoning, without calls; the report after it keeps its turn open. */
  const thought = (text: string): HistoryEntry[] => [
    historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: { text, reasoning: 'Look' },
    }),
    report(3, false),
  ];

  it.each<{
    name: string;
    entries?: HistoryEntry[];
    draft: Draft;
    waits?: boolean;
    idle?: boolean;
    marked: string[];
  }>([
    {
      name: 'reasoning is the last step',
      draft: reasoningDraft,
      marked: ['draft'],
    },
    {
      name: 'reasoning, then text',
      draft: { ...reasoningDraft, text: 'Answer', textAt: 5 },
      marked: [],
    },
    {
      name: 'reasoning, then a call',
      draft: {
        ...callDraft(['c8', 'find_runbooks', '']),
        reasoning: 'Check',
        reasoningAt: 4,
      },
      marked: [],
    },
    {
      name: 'reasoning and text, then reasoning: the later one alone',
      entries: thought('Reply'),
      draft: reasoningDraft,
      marked: ['draft'],
    },
    {
      name: 'two reasonings in a row: both',
      entries: thought(''),
      draft: reasoningDraft,
      marked: ['seq-2', 'draft'],
    },
    {
      name: 'a call waits for the user',
      entries: [answer(2, [['c1', 'create_ticket']])],
      draft: reasoningDraft,
      waits: true,
      marked: [],
    },
    {
      name: 'the agent does not work',
      draft: reasoningDraft,
      idle: true,
      marked: [],
    },
  ])('$name', ({ entries = [], draft, waits, idle, marked }) => {
    const view = feedViewOf(
      conversationView({
        ...(idle ? {} : { chat: workingChat() }),
        entries: [task, ...entries],
        decisions: waits ? [ticketDecision(true)] : [],
      }),
    );
    const running = feedMessages(view, draft)
      .flatMap(partsOf)
      .flatMap((part) =>
        part.type === 'reasoning' && part.status?.type === 'running'
          ? [part.id]
          : [],
      );

    expect(running).toEqual(marked);
  });
});
