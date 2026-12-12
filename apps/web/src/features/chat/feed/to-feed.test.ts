import type { FileSummary, Form, HistoryEntry } from '@overture-os/contracts';
import type { ThreadMessageLike } from '@assistant-ui/react';
import { describe, expect, it } from 'vitest';

import {
  agentContent,
  agentPageView,
  agentNode,
  confirmation,
  conversationView,
  fixtureId,
  fixtureTime,
  historyEntry,
  pendingMessage,
  recordConfirmation,
  threadSummary,
  DEEP_AGENT_NAME,
  deepAgentOrigin,
} from '@/test/fixtures';

import {
  commentarySeqOf,
  applyDraftPart,
  canFork,
  draftAfterRead,
  feedViewOf,
  isOwnTextMessage,
  newDividerSeq,
  scheduleCardOf,
  stripAgents,
  taskCardOf,
  toFeed,
  trayEntries,
  waitingDecisions,
  type Draft,
  type DraftPart,
  type OptimisticEntry,
  type ToolCallOf,
  type AnswerRefusedPartData,
  type EventPartData,
  type TrainingCardPartData,
  type TrainingRoundPartData,
} from './to-feed';

/** `id` and the non-text parts of each message: `tool:<name>#<callId>` or the `data-*` part type. */
function summary(messages: readonly ThreadMessageLike[]): string[] {
  return messages.map((message) => {
    const parts = typeof message.content === 'string' ? [] : message.content;
    const marks = parts.flatMap((part) => {
      if (part.type === 'text') {
        const seq = commentarySeqOf(part);
        return seq === null ? [] : [`commentary:${seq}`];
      }
      if (part.type === 'tool-call')
        return [`tool:${part.toolName}#${part.toolCallId}`];
      if (part.type === 'data-answer-refused') {
        const data = part.data as AnswerRefusedPartData;
        return [`${part.type}:${data.missingReport}`];
      }
      return [part.type];
    });
    return [message.id, ...marks].join(' ');
  });
}

const task = historyEntry({ kind: 'task', seq: 1 });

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

/** A model answer at `seq` with text and finished calls `calls` (callId, tool). */
function answer(
  seq: number,
  calls: ReadonlyArray<[callId: string, tool: string]> = [],
): HistoryEntry {
  return historyEntry({
    kind: 'model_answer',
    seq,
    content: {
      text: 'Reply',
      toolCalls: calls.map(([callId, tool]) => ({
        callId,
        tool,
        server: null,
        args: {},
        state: 'done' as const,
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

const notice: HistoryEntry = {
  seq: 2,
  kind: 'notice',
  createdAt: fixtureTime(2),
  content: { text: 'Note for the model' },
};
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
  textAt: 0,
  reasoningAt: null,
});

describe('toFeed', () => {
  // KD-3, KD-4, Invariants 2 and 3 (the rule): order and content of the feed and the tray. `toolFree` — the answers
  // «Ask aside» may cut after (improvements KD-3), checked where the row names them.
  it.each<{
    name: string;
    view: ReturnType<typeof conversationView>;
    draft: Draft | null;
    optimistic: OptimisticEntry[];
    feed: string[];
    tray: string[];
    toolFree?: string[];
  }>([
    {
      // feed-widgets AC-05.1, Invariant 5: the waiting call keeps its row; neither its decision nor a subagent's is drawn.
      name: 'a call waiting for its decision keeps its row and no decision is drawn',
      view: conversationView({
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
                  tool: 'create_ticket',
                  server: 'backoffice',
                  args: {},
                  state: 'awaiting_confirmation' as const,
                },
              ],
            },
          }),
        ],
        decisions: [
          confirmation({
            decisionId: 'd1',
            agentId: 'root',
            createdAt: fixtureTime(2.5),
          }),
          confirmation({
            decisionId: 'd2',
            agentId: 'a1',
            createdAt: fixtureTime(2.6),
          }),
        ],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-2 tool:create_ticket#c1'],
      tray: [],
    },
    {
      // improvements KD-3, AC-09.1: a fork the server refuses must not be offered after an answer with calls.
      name: 'only an answer without tool calls is tool-free',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'create_ticket']]),
          result(3, 'c1', 'create_ticket', 'success'),
          answer(4),
        ],
      }),
      draft: null,
      optimistic: [],
      // A turn's answers are one message: the earlier text is commentary, the id and flags are the last answer's.
      feed: ['seq-1', 'seq-4 tool:create_ticket#c1 commentary:2'],
      tray: [],
      toolFree: ['seq-4'],
    },
    {
      name: 'the deep agent run row stands for its successful start',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c2', 'start_deep_agent']]),
          result(3, 'c2', 'start_deep_agent', 'success'),
          answer(4),
        ],
        decisions: [
          confirmation({
            decisionId: 'brief',
            agentId: 'root',
            kind: 'agents.brief',
            tool: 'start_deep_agent',
            server: null,
            status: 'resolved',
            resolution: { approve: true, args: {} },
            createdAt: fixtureTime(2.2),
            resolvedAt: fixtureTime(2.4),
          }),
        ],
        agents: [
          agentNode({
            agentId: 'w1',
            name: 'Research',
            origin: deepAgentOrigin(),
            createdAt: fixtureTime(2.5),
          }),
        ],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-2', 'agent-w1 data-run-card', 'seq-4'],
      tray: [],
    },
    {
      // feed-widgets KD-5: only a successful start is its run row; a refused or rejected start keeps its call row.
      name: 'a successful start_agent is not drawn, a refused and a rejected one are',
      view: conversationView({
        entries: [
          task,
          answer(2, [
            ['c1', 'start_agent'],
            ['c2', 'start_agent'],
            ['c3', 'start_agent'],
          ]),
          result(3, 'c1', 'start_agent', 'success'),
          result(4, 'c2', 'start_agent', 'refused'),
          result(5, 'c3', 'start_agent', 'rejected'),
        ],
        agents: [agentNode({ agentId: 'a1', createdAt: fixtureTime(2.5) })],
      }),
      draft: null,
      optimistic: [],
      feed: [
        'seq-1',
        'seq-2 tool:start_agent#c2 tool:start_agent#c3',
        'agent-a1 data-run-card',
      ],
      tray: [],
    },
    {
      // feed-widgets KD-5: the chat's successful start of the trainer is its run row, not a call row.
      name: 'a successful start_trainer call is the run row, not a call row',
      view: conversationView({
        entries: [
          task,
          answer(2, [['c1', 'start_trainer']]),
          result(3, 'c1', 'start_trainer', 'success'),
        ],
        agents: [agentNode({ agentId: 'a1', createdAt: fixtureTime(2.5) })],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-2', 'agent-a1 data-run-card'],
      tray: [],
    },
    {
      // feed-widgets AC-05.1: the question card waits in the stack, its call keeps the row in the feed.
      name: 'an ask_user call keeps its row while its question card waits',
      view: conversationView({
        entries: [task, askAnswer(2, 'c1')],
        decisions: [questionCard('root')],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-2 tool:ask_user#c1'],
      tray: [],
    },
    {
      name: 'notice and compaction stay out of the feed',
      view: conversationView({
        entries: [task, notice, compaction, answer(4)],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-4'],
      tray: [],
    },
    {
      // uxrd.md MC-15, deep-agents AC-05.1: the refusal for a lacking final report names the subagent from the entry.
      name: 'a notice over a lacking final report is a feed line with the subagent name',
      view: conversationView({ entries: [task, answer(4), reportNotice] }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-4', 'seq-6 data-answer-refused:answer'],
      tray: [],
    },
    {
      name: 'a feed entry whose messageId is queued stays at the end and out of the tray; the draft is last',
      view: conversationView({
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: null,
        },
        entries: [task, answer(2)],
        pending: [
          pendingMessage({ messageId: 'm1', text: 'And attach the links' }),
          pendingMessage({ messageId: 'm2', text: 'One more' }),
        ],
      }),
      draft: answerDraft('Writing the answer'),
      optimistic: [sentLocally],
      feed: ['seq-1', 'seq-2', 'local-o1', 'draft'],
      tray: ['m2'],
    },
    {
      // turn-context KD-5, AC-11.1: the root waiting for a place shows the queued row at the end of the feed.
      name: 'the root queued at the limit without a draft ends the feed with the queued row',
      view: conversationView({
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: 'agent_limit',
        },
        entries: [task, answer(2)],
      }),
      draft: null,
      optimistic: [],
      feed: ['seq-1', 'seq-2', 'queued data-queued'],
      tray: [],
    },
    {
      // turn-context KD-5, AC-11.3: once the answer is being written the queued row is gone.
      name: 'a draft replaces the queued row',
      view: conversationView({
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: 'agent_limit',
        },
        entries: [task, answer(2)],
      }),
      draft: answerDraft('Writing the answer'),
      optimistic: [],
      feed: ['seq-1', 'seq-2', 'draft'],
      tray: [],
    },
  ])(
    'toFeed places entries by seq and run rows after the last entry created not later than them: $name',
    ({ view, draft, optimistic, feed, tray, toolFree }) => {
      const feedView = feedViewOf(view);
      const messages = toFeed(feedView, draft, optimistic);

      expect(summary(messages)).toEqual(feed);
      if (toolFree !== undefined)
        expect(
          messages
            .filter(
              (message) => message.metadata?.custom?.['toolFree'] === true,
            )
            .map((message) => message.id),
        ).toEqual(toolFree);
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
    {
      name: 'a message queued on the server without files',
      pending: [pendingMessage({ messageId: 'm3', text: 'One more' })],
      optimistic: [],
      tray: [{ text: 'One more', files: 0 }],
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
  ])('toFeed carries the files of $name', ({ view, optimistic, id, files }) => {
    const message = toFeed(view, null, optimistic).find(
      (feedMessage) => feedMessage.id === id,
    );
    const carried = message?.metadata?.custom?.['files'] as
      FileSummary[] | undefined;
    expect(carried?.map((file) => file.name)).toEqual(files);
  });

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
    'toFeed shows the mentions of a message: $name',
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
      const custom = toFeed(view, null, []).find(
        (message) => message.id === 'seq-2',
      )?.metadata?.custom;
      expect(custom?.['mentions']).toEqual([pill]);
      expect(
        (custom?.['files'] as FileSummary[]).map((file) => file.name),
      ).toEqual(tiles);
    },
  );

  // feed-widgets AC-05.1: a call read before its decision opened keeps its read state in the entry; while the feed's
  // own agent waits on an open decision for that tool the row reads «awaiting confirmation», as a full read gives it.
  // Catches a live row that spins as «running» for as long as the card waits.
  it.each([
    {
      name: "the feed's agent waits on the tool",
      agentId: 'root',
      state: 'awaiting_confirmation',
    },
    {
      name: "another agent's decision for the same tool",
      agentId: 'a1',
      state: 'requested',
    },
  ])('the state of an unfinished call: $name', ({ agentId, state }) => {
    const messages = toFeed(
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
              agentId,
              kind: 'identity.instructions',
              tool: 'set_personal_instructions',
              server: null,
              args: { text: 'Answer briefly.' },
              content: { text: 'Answer briefly.' },
              createdAt: fixtureTime(2.5),
            }),
          ],
        }),
      ),
      null,
      [],
    );
    const call = messages
      .flatMap((message) =>
        typeof message.content === 'string' ? [] : message.content,
      )
      .find((part) => part.type === 'tool-call');
    expect(
      call?.type === 'tool-call'
        ? Reflect.get(Object(call.artifact), 'state')
        : undefined,
    ).toBe(state);
  });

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
    const messages = toFeed(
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
      null,
      [],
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

  // UXRD run card part 4: the deep agent card shows the question of the brief that started it; data-model KD-5:
  // the brief names its deep agent by name (here in another case), and another deep agent's brief is not its.
  it('the deep agent run card carries the question the brief ran with', () => {
    const view = conversationView({
      decisions: [
        confirmation({
          decisionId: 'brief',
          agentId: 'root',
          kind: 'agents.brief',
          args: {
            deepAgent: 'research',
            question: 'Original',
            boundaries: '',
            result: '',
          },
          content: {
            deepAgent: 'research',
            question: 'Original',
            boundaries: '',
            result: '',
          },
          status: 'resolved',
          resolution: {
            approve: true,
            args: {
              deepAgent: 'research',
              question: 'Corrected',
              boundaries: '',
              result: '',
            },
          },
          createdAt: fixtureTime(2.2),
          resolvedAt: fixtureTime(2.4),
        }),
        confirmation({
          decisionId: 'other-brief',
          agentId: 'root',
          kind: 'agents.brief',
          args: {
            deepAgent: 'Log research',
            question: 'Someone else',
            boundaries: '',
            result: '',
          },
          content: {
            deepAgent: 'Log research',
            question: 'Someone else',
            boundaries: '',
            result: '',
          },
          status: 'resolved',
          resolution: {
            approve: true,
            args: {
              deepAgent: 'Log research',
              question: 'Someone else',
              boundaries: '',
              result: '',
            },
          },
          createdAt: fixtureTime(2.3),
          resolvedAt: fixtureTime(2.35),
        }),
      ],
      agents: [
        agentNode({
          agentId: 'w1',
          name: DEEP_AGENT_NAME,
          origin: deepAgentOrigin(),
          createdAt: fixtureTime(2.5),
        }),
      ],
    });

    const card = toFeed(feedViewOf(view), null, [])
      .flatMap((message) =>
        typeof message.content === 'string' ? [] : message.content,
      )
      .find((part) => part.type === 'data-run-card');

    expect(card).toMatchObject({
      data: { agentId: 'w1', briefQuestion: 'Corrected' },
    });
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

  // The `delta` rule, per kind (model-catalogue KD-5, AC-20.1): a part delivered twice or after a gap neither doubles
  // nor loses text, and the answer's first part keeps the reasoning before it.
  it.each<{
    name: string;
    draft: Draft | null;
    part: Omit<DraftPart, 'at'>;
    expected: Draft | null;
  }>([
    {
      name: 'offset 0 in the middle of an answer starts it anew',
      draft: answerDraft('Hello'),
      part: { kind: 'text', offset: 0, text: 'Again' },
      expected: { text: 'Again', reasoning: '', textAt: 7, reasoningAt: null },
    },
    {
      name: 'offset equal to the length appends',
      draft: answerDraft('Hello'),
      part: { kind: 'text', offset: 5, text: ', world' },
      expected: answerDraft('Hello, world'),
    },
    {
      name: 'a repeated part is dropped',
      draft: answerDraft('Hello'),
      part: { kind: 'text', offset: 2, text: 'llo' },
      expected: answerDraft('Hello'),
    },
    {
      name: 'a part after a gap is dropped',
      draft: answerDraft('Hello'),
      part: { kind: 'text', offset: 9, text: 'there' },
      expected: answerDraft('Hello'),
    },
    {
      name: 'a part without a start is dropped',
      draft: null,
      part: { kind: 'text', offset: 4, text: 'world' },
      expected: null,
    },
    {
      name: 'reasoning at offset 0 starts the draft with the reasoning',
      draft: null,
      part: { kind: 'reasoning', offset: 0, text: 'Check the logs' },
      expected: {
        text: '',
        reasoning: 'Check the logs',
        textAt: null,
        reasoningAt: 7,
      },
    },
    {
      name: "the answer's first part keeps the reasoning",
      draft: {
        text: '',
        reasoning: 'Check the logs',
        textAt: null,
        reasoningAt: 3,
      },
      part: { kind: 'text', offset: 0, text: 'Found' },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        textAt: 7,
        reasoningAt: 3,
      },
    },
    {
      name: 'new reasoning at offset 0 starts only the reasoning',
      draft: {
        text: 'Found',
        reasoning: 'Check the logs',
        textAt: 4,
        reasoningAt: 3,
      },
      part: { kind: 'reasoning', offset: 0, text: 'Now metrics' },
      expected: {
        text: 'Found',
        reasoning: 'Now metrics',
        textAt: 4,
        reasoningAt: 7,
      },
    },
    {
      name: 'reasoning at its own length appends while the answer has text',
      draft: { text: 'Found', reasoning: 'Check', textAt: 4, reasoningAt: 3 },
      part: { kind: 'reasoning', offset: 5, text: ' the logs' },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        textAt: 4,
        reasoningAt: 3,
      },
    },
    {
      name: "reasoning after a gap in its own kind is dropped, even at the answer's length",
      draft: {
        text: 'Found it',
        reasoning: 'Check',
        textAt: 4,
        reasoningAt: 3,
      },
      part: { kind: 'reasoning', offset: 8, text: 'logs' },
      expected: {
        text: 'Found it',
        reasoning: 'Check',
        textAt: 4,
        reasoningAt: 3,
      },
    },
  ])(
    'draft parts follow the offset rule: $name',
    ({ draft, part, expected }) => {
      expect(applyDraftPart(draft, { ...part, at: 7 })).toEqual(expected);
    },
  );

  // turn-context AC-02.6: the answer's reasoning is its reasoning row, before its text; no reasoning, no row.
  it.each<[string, string | null, string[]]>([
    [
      'with reasoning',
      'Weighing the logs',
      ['reasoning:Weighing the logs', 'text'],
    ],
    ['without reasoning', null, ['text']],
  ])('an answer %s', (_, reasoning, parts) => {
    const view = feedViewOf(
      conversationView({
        entries: [
          task,
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'Reply', toolCalls: [], reasoning },
          }),
        ],
      }),
    );
    const content = toFeed(view, null, []).at(-1)?.content;
    expect(
      typeof content === 'string'
        ? []
        : content?.map((part) =>
            part.type === 'reasoning' ? `reasoning:${part.text}` : part.type,
          ),
    ).toEqual(parts);
  });

  // conversation-files KD-5, AC-09.2: the agent's file card stands right under the answer that saved it, not at the
  // end of the turn; a save that wrote no file has no card.
  it.each<{
    name: string;
    calls: ReadonlyArray<[callId: string, tool: string]>;
    file: FileSummary | null;
    feed: string[];
  }>([
    {
      name: 'a saved file is its card right after the answer, before the next answer',
      calls: [['c1', 'save_file']],
      file: fileSummary(1, 'errors-by-hour.csv'),
      feed: ['seq-1', 'seq-2 tool:save_file#c1', 'file-c1 data-file', 'seq-4'],
    },
    {
      name: 'with two calls in the answer the card stands under the last call row',
      calls: [
        ['c1', 'save_file'],
        ['c2', 'create_ticket'],
      ],
      file: fileSummary(1, 'errors-by-hour.csv'),
      feed: [
        'seq-1',
        'seq-2 tool:save_file#c1 tool:create_ticket#c2',
        'file-c1 data-file',
        'seq-4',
      ],
    },
    {
      name: 'a save without a file has no card',
      calls: [['c1', 'save_file']],
      file: null,
      feed: ['seq-1', 'seq-4 tool:save_file#c1 commentary:2'],
    },
  ])('$name', ({ calls, file, feed }) => {
    const view = feedViewOf(
      conversationView({
        entries: [
          task,
          answer(2, calls),
          historyEntry({
            kind: 'tool_result',
            seq: 3,
            content: {
              callId: 'c1',
              tool: 'save_file',
              server: null,
              outcome: file === null ? 'tool_error' : 'success',
              file,
            },
          }),
          answer(4),
        ],
      }),
    );

    expect(summary(toFeed(view, null, []))).toEqual(feed);
  });

  // KD-2: a `delta` that arrives after its stored answer was read leaves no draft behind the answer; a draft whose
  // answer or reasoning changed while the read was on the way belongs to the next step and stays (model-catalogue
  // KD-5).
  it.each<{ name: string; atStart: Draft; atEnd: Draft; feed: string[] }>([
    {
      name: 'a late delta after the stored answer is dropped by the next read that finds the chat idle',
      atStart: answerDraft('Note '),
      atEnd: answerDraft('Note '),
      feed: ['seq-1', 'seq-2'],
    },
    {
      name: 'a draft whose reasoning alone changed during the read stays',
      atStart: { text: '', reasoning: 'Check', textAt: null, reasoningAt: 3 },
      atEnd: {
        text: '',
        reasoning: 'Check the logs',
        textAt: null,
        reasoningAt: 3,
      },
      feed: ['seq-1', 'seq-2', 'draft reasoning'],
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
        },
        entries: [task, answer(2)],
      }),
    );

    const draft = draftAfterRead({
      draftAtStart: atStart,
      draft: atEnd,
      added: 0,
      view,
    });

    expect(summary(toFeed(view, draft, []))).toEqual(feed);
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
  ])('toFeed sets mcp.app for $name', ({ outcome, resourceUri, app }) => {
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
    const parts = toFeed(view, null, []).flatMap((message) =>
      typeof message.content === 'string' ? [] : message.content,
    );
    const part = parts.find((p) => p.type === 'tool-call');
    expect(part?.type === 'tool-call' ? part.mcp?.app : null).toEqual(app);
  });

  // trainer-continue KD-5, DC-3, AC-03.5, AC-08.4, Invariant 4: a card per training of the read window — the first at
  // the history's start, each next one right under the answer whose `retrain` succeeded; a training's result notice
  // is the trainer's line and its own card's result; numbers count back from `training.round`.
  describe('training cards', () => {
    const roundNotice = (seq: number, version: number): HistoryEntry => ({
      seq,
      kind: 'notice',
      createdAt: fixtureTime(seq),
      content: {
        text: `Version ${version} result`,
        trainingRound: {
          version,
          proposedBetter: 3,
          baseBetter: 1,
          equal: 1,
          notCompared: 0,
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
    /** Ids, with each training card as `card:<number>:<name>:<last>:<result version>` and each result line. */
    const cards = (view: ReturnType<typeof trainingView>) =>
      toFeed(view, null, []).flatMap((message) => {
        const part =
          typeof message.content === 'string' ? undefined : message.content[0];
        if (part?.type === 'data-training-card') {
          const data = part.data as TrainingCardPartData;
          return [
            `card:${data.number}:${data.name}:${data.last}:${data.result?.version ?? '-'}`,
          ];
        }
        if (part?.type === 'data-training-round')
          return [
            `result:${(part.data as TrainingRoundPartData).result?.version ?? 'none'}`,
          ];
        return [String(message.id)];
      });

    it.each<{
      name: string;
      view: ReturnType<typeof trainingView>;
      feed: string[];
    }>([
      {
        name: 'the window holds the start: the first card stands first',
        view: trainingView([task, answer(2)]),
        feed: ['card:1:Payments:true:-', 'seq-1', 'seq-2'],
      },
      {
        name: 'the window misses the start: no first card',
        view: trainingView([answer(2)], { hasOlder: true }),
        feed: ['seq-2'],
      },
      {
        name: 'a successful retrain puts a card under its answer, a refused one none; the result notice is a line and its card result',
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
          'card:1:Payments:false:2',
          'seq-1',
          'result:2',
          'seq-3',
          'seq-4',
          'seq-6',
          'seq-7',
          'card:2:Payments:true:-',
          'seq-9',
        ],
      },
      {
        name: 'a training that ended without a version leaves its line',
        view: trainingView([
          task,
          answer(2),
          {
            seq: 3,
            kind: 'notice',
            createdAt: fixtureTime(3),
            content: { text: 'No version', trainingRound: null },
          },
        ]),
        feed: ['card:1:Payments:true:-', 'seq-1', 'seq-2', 'result:none'],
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
          'card:1:Payments:false:-',
          'seq-1',
          'seq-2',
          'seq-3',
          'card:2:Payments:false:-',
          'seq-5',
          'seq-6',
          'card:3:Payments:true:-',
        ],
      },
      {
        name: 'a window from the middle numbers its cards from the latest, not from the window',
        view: trainingView([ask(10), ...retrain(11, 'success')], {
          hasOlder: true,
          round: 4,
        }),
        feed: ['seq-10', 'seq-11', 'card:4:Payments:true:-'],
      },
    ])('$name', ({ view, feed }) => {
      expect(cards(view)).toEqual(feed);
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
    {
      name: "the root's and a nested subagent's decisions stand together",
      decisions: [
        confirmation({
          decisionId: 'sub',
          agentId: 'deep-sub',
          createdAt: fixtureTime(2),
        }),
        confirmation({
          decisionId: 'chat',
          agentId: 'root',
          createdAt: fixtureTime(4),
        }),
      ],
      stack: ['sub', 'chat'],
    },
    {
      name: 'equal times keep the API order',
      decisions: [
        confirmation({ decisionId: 'd2', createdAt: fixtureTime(2) }),
        confirmation({ decisionId: 'd1', createdAt: fixtureTime(2) }),
      ],
      stack: ['d2', 'd1'],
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
      name: 'the root waits for a decision',
      view: conversationView({ chat: chat('awaiting_confirmation') }),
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
      name: 'every agent of the tree has finished',
      view: conversationView({
        agents: [
          agentNode({ agentId: 'a1', status: 'completed' }),
          agentNode({ agentId: 'a2', status: 'failed' }),
        ],
      }),
      expected: true,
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

describe('stripAgents', () => {
  const strip = (view: Parameters<typeof conversationView>[0]) =>
    stripAgents(feedViewOf(conversationView(view))).map(
      (agent) =>
        `${agent.agentId}:${agent.status}:${agent.decisionId}:${agent.waitReason}`,
    );

  // improvements AC-12.1, AC-12.2, IM-11: who stands in the strip, as what, in which order, and which card it leads to.
  it.each([
    {
      name: 'a working and a waiting agent, the waiting first',
      view: {
        agents: [
          agentNode({ agentId: 'a1', status: 'working' }),
          agentNode({ agentId: 'a2', status: 'awaiting_confirmation' }),
          agentNode({ agentId: 'a3', status: 'completed' }),
        ],
        decisions: [confirmation({ decisionId: 'd2', agentId: 'a2' })],
      },
      expected: ['a2:awaiting_confirmation:d2:null', 'a1:working:null:null'],
    },
    {
      name: 'a deep agent whose subagent waits stands as waiting, on the subagent decision',
      view: {
        agents: [
          agentNode({
            agentId: 'deep',
            status: 'working',
            origin: deepAgentOrigin(),
            children: [
              agentNode({
                agentId: 'sub',
                parentId: 'deep',
                status: 'awaiting_confirmation',
              }),
            ],
          }),
        ],
        decisions: [
          confirmation({
            decisionId: 'd-old',
            agentId: 'sub',
            status: 'resolved',
          }),
          confirmation({ decisionId: 'd-sub', agentId: 'sub' }),
        ],
      },
      expected: ['deep:awaiting_confirmation:d-sub:null'],
    },
    {
      // turn-context KD-5, AC-11.2, Invariant 3: the strip takes the agent's own wait reason, never its subtree's.
      name: 'an agent waiting for a place carries its reason; one whose subagent waits for a place does not',
      view: {
        agents: [
          agentNode({
            agentId: 'a1',
            status: 'working',
            waitReason: 'agent_limit',
          }),
          agentNode({
            agentId: 'a2',
            status: 'working',
            children: [
              agentNode({
                agentId: 'sub',
                parentId: 'a2',
                status: 'working',
                waitReason: 'agent_limit',
              }),
            ],
          }),
        ],
      },
      expected: ['a1:working:null:agent_limit', 'a2:working:null:null'],
    },
    {
      name: 'every agent has finished',
      view: {
        agents: [
          agentNode({ agentId: 'a1', status: 'completed' }),
          agentNode({ agentId: 'a2', status: 'failed' }),
        ],
      },
      expected: [],
    },
  ])('$name', ({ view, expected }) => {
    expect(strip(view)).toEqual(expected);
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
      toFeed(feedViewOf(conversationView({ entries })), null, []),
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
      name: 'a failure without a model is a reply error without the name',
      view: feedViewOf(
        conversationView({
          entries: [task, failed('model_disabled', null)],
        }),
      ),
      expected: { error: { reason: 'model_disabled', model: null } },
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
    {
      name: "a quota failure on an agent page names the event model, not the agent's",
      view: feedViewOf(
        agentPageView({
          entries: [
            task,
            failed('quota_exhausted', 'anthropic/claude-sonnet-5-5'),
          ],
        }),
      ),
      expected: { line: 'anthropic/claude-sonnet-5-5' },
    },
  ])('$name', ({ view, expected }) => {
    const message = toFeed(view, null, []).find(
      (candidate) => candidate.id === 'seq-2',
    );
    const status = message?.status;
    const part =
      typeof message?.content === 'string' ? undefined : message?.content?.[0];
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
