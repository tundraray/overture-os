import { z } from 'zod';

import {
  type AgentConfirmation,
  type AgentHistoryEntry,
  type AgentView as AgentsAgentView,
  type DeepAgentRun,
  type HistoryWindow,
  type ShownMessages,
  type ViewOperations,
} from '@overture-os/agents';
import {
  AgentMessageKindSchema,
  AGENTS_BRIEF_CONFIRMATION,
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  CREATE_RECORD_TOOL,
  DELETE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  FileSummarySchema,
  HISTORY_PAGE_SIZE,
  IdSchema,
  LIBRARY_RECORD_CONFIRMATION,
  MentionSchema,
  MessageContextSchema,
  READ_RECORD_TOOL,
  ReasoningLevelSchema,
  type AgentNode,
  type AgentView,
  type BackgroundScript,
  type Confirmation,
  type ConversationView,
  type DeepAgentRunView,
  type HistoryEntry,
  type HistoryQuery,
  type ModelChoice,
  type PendingMessage,
  type RecordFocus,
  type RecordFocusAction,
  type RunOrigin,
  type TestRunSummary,
} from '@overture-os/contracts';
import type { ConversationRow, TrainingRow } from '@overture-os/db';
import type { StepMessage } from '@overture-os/runtime';

import { TEST_RUN_SUMMARY_TOOLS, type TrainingService } from '../../training';

/**
 * The views of `agents` and `runtime` as the chat API returns them (* ConversationView, AgentNode, Confirmation):
 * every `Date`
 * becomes an ISO string, and each result is a value of the `contracts` schema's type without a cast.
 * Pure functions; `ConversationsService` and the agent routes share them.
 */

const iso = (date: Date): string => date.toISOString();

const isoOrNull = (date: Date | null): string | null =>
  date === null ? null : iso(date);

/**
 * The record a run started from, field by field: an origin read from a snapshot may carry more than
 * the contract (such as the author's `disabled`), and none of it reaches the web.
 */
function toRunOrigin(origin: RunOrigin): RunOrigin {
  return {
    recordId: origin.recordId,
    kind: origin.kind,
    version: origin.version,
    name: origin.name,
    author:
      origin.author === null
        ? null
        : { id: origin.author.id, name: origin.author.name },
    builtinKey: origin.builtinKey,
    subagent: origin.subagent,
  };
}

/**
 * The model and reasoning level of a conversation's next turn (turn-context «Вид беседы `chat`»): the saved choice, else
 * the conversation's own.
 */
export function nextTurnOf(
  row: Pick<
    ConversationRow,
    'model' | 'reasoning' | 'nextModel' | 'nextReasoning'
  >,
): ModelChoice {
  return {
    model: row.nextModel ?? row.model,
    reasoning: ReasoningLevelSchema.parse(row.nextReasoning ?? row.reasoning),
  };
}

/** An agent with the run's name, the record it started from (`null` at a root) and its first-run mark. */
export function toAgentView(view: AgentsAgentView): AgentView {
  return {
    agentId: view.agentId,
    parentId: view.parentId,
    rootId: view.rootId,
    depth: view.depth,
    name: view.name,
    origin: view.origin === null ? null : toRunOrigin(view.origin),
    firstRun: view.firstRun,
    description: view.description,
    model: view.model,
    status: view.status,
    failureReason: view.failureReason,
    waitReason: view.waitReason,
    forkedFrom: view.forkedFrom === null ? null : { ...view.forkedFrom },
    createdAt: iso(view.createdAt),
    finishedAt: isoOrNull(view.finishedAt),
  };
}

/**
 * The subtree under `parentId` (that agent itself not included): its children with their subtrees,
 * each level in the order of `agents`, which the agents' `list` returns in creation order.
 */
export function toAgentTree(
  agents: readonly AgentsAgentView[],
  parentId: string,
): AgentNode[] {
  const byParent = new Map<string, AgentView[]>();

  for (const view of agents.map(toAgentView)) {
    if (view.parentId === null) continue;

    const siblings = byParent.get(view.parentId) ?? [];
    siblings.push(view);
    byParent.set(view.parentId, siblings);
  }

  const nodesOf = (id: string): AgentNode[] =>
    (byParent.get(id) ?? []).map((view) => ({
      ...view,
      children: nodesOf(view.agentId),
    }));

  return nodesOf(parentId);
}

/** A message without its context, which only the agent reads, and the computer it was written on, which no client learns. */
function shownMessage<
  Content extends {
    readonly context: unknown;
    readonly installationId?: string | null;
  },
>({ context: _context, installationId: _installationId, ...shown }: Content) {
  return shown;
}

/**
 * A history entry as stored; a `model_answer` keeps its tool calls. The chip of a `task` or a
 * `user_message` and the `refusalDetail` of a `tool_result` pass as stored.
 */
export function toHistoryEntry(entry: AgentHistoryEntry): HistoryEntry {
  const createdAt = iso(entry.createdAt);

  switch (entry.kind) {
    case 'model_answer':
      return {
        seq: entry.seq,
        kind: entry.kind,
        createdAt,
        content: {
          generationId: entry.content.generationId,
          text: entry.content.text,
          toolCalls: entry.content.toolCalls.map((call) => ({ ...call })),
          reasoning: entry.content.reasoning,
          firstTokenAt: entry.content.firstTokenAt,
          ...(entry.content.parentCallId === undefined
            ? {}
            : { parentCallId: entry.content.parentCallId }),
        },
      };
    case 'task':
      return { ...entry, createdAt, content: shownMessage(entry.content) };
    case 'user_message':
      return { ...entry, createdAt, content: shownMessage(entry.content) };
    default:
      return { ...entry, createdAt };
  }
}

/** The next `afterSeq` of a history page: the last seq of a full page, `null` when everything is read. */
export const nextAfterSeqOf = (
  entries: readonly AgentHistoryEntry[],
): number | null =>
  entries.length === HISTORY_PAGE_SIZE ? (entries.at(-1)?.seq ?? null) : null;

/**
 * The window fields of a history view: its entries, `hasOlder`, and `nextAfterSeq` of a read
 * after `afterSeq` — `null` in a window read without it.
 */
export function toWindowFields(
  window: HistoryWindow,
  query: HistoryQuery,
): Pick<ConversationView, 'entries' | 'nextAfterSeq' | 'hasOlder'> {
  return {
    entries: window.entries.map(toHistoryEntry),
    nextAfterSeq:
      query.afterSeq === undefined ? null : nextAfterSeqOf(window.entries),
    hasOlder: window.hasOlder,
  };
}

/**
 * A decision request in any status, with the record the asking agent started from: `views` are the
 * agents of its tree; the root, and an agent not among them, has none.
 */
export function toConfirmation(
  confirmation: AgentConfirmation,
  views: readonly Pick<AgentsAgentView, 'agentId' | 'origin'>[],
): Confirmation {
  const origin =
    views.find((view) => view.agentId === confirmation.agentId)?.origin ?? null;

  return {
    ...confirmation,
    origin: origin === null ? null : toRunOrigin(origin),
    createdAt: iso(confirmation.createdAt),
    resolvedAt: isoOrNull(confirmation.resolvedAt),
  };
}

/** A deep agent run (`GET /agents/:agentId/run`). */
export function toDeepAgentRunView(run: DeepAgentRun): DeepAgentRunView {
  return {
    origin: toRunOrigin(run.origin),
    brief: {
      question: run.brief.question,
      boundaries: run.brief.boundaries,
      result: run.brief.result,
    },
  };
}

/** The focus action of a record tool that names its record in `recordId`. */
const RECORD_ID_ACTIONS: Readonly<Record<string, RecordFocusAction>> = {
  [READ_RECORD_TOOL]: 'read',
  [EDIT_RECORD_TOOL]: 'changed',
  [DELETE_RECORD_TOOL]: 'deleted',
};

const RecordIdArgsSchema = z.object({ recordId: IdSchema });
const DeepAgentArgsSchema = z.object({ deepAgent: z.string() });

/** A deep agent run the root started, as the conversation's agents show it. */
type StartedRun = Pick<AgentsAgentView, 'origin'>;

type ToolResultEntry = Extract<HistoryEntry, { kind: 'tool_result' }>;

/**
 * The record of a successful root call and what the call did to it: a record tool names it in its
 * arguments; a create in the card the user approved (the id `review` chose) — the root runs
 * one call at a time, so it is the last approved `create_record` request resolved before the result; a
 * brief start — the tool being the one of the root's `agents.brief` requests — in the record of the last
 * deep agent the root started under the name it gave. `undefined` — the call is not about a record.
 */
function focusTargetOf(
  result: ToolResultEntry,
  confirmations: readonly Confirmation[],
  startedRuns: readonly StartedRun[],
):
  | { readonly recordId: string; readonly action: RecordFocusAction }
  | undefined {
  const { tool, args: callArgs } = result.content;
  const byId = RECORD_ID_ACTIONS[tool];
  if (byId !== undefined) {
    const args = RecordIdArgsSchema.safeParse(callArgs);
    return args.success
      ? { recordId: args.data.recordId, action: byId }
      : undefined;
  }
  if (tool === CREATE_RECORD_TOOL) {
    const card = confirmations.findLast(
      (confirmation) =>
        confirmation.kind === LIBRARY_RECORD_CONFIRMATION &&
        confirmation.tool === CREATE_RECORD_TOOL &&
        confirmation.resolution?.approve === true &&
        confirmation.resolvedAt !== null &&
        confirmation.resolvedAt <= result.createdAt,
    );

    const content = RecordIdArgsSchema.safeParse(card?.content);
    return content.success
      ? { recordId: content.data.recordId, action: 'created' }
      : undefined;
  }

  const startsDeepAgent = confirmations.some(
    (confirmation) =>
      confirmation.kind === AGENTS_BRIEF_CONFIRMATION &&
      confirmation.tool === tool,
  );

  if (!startsDeepAgent) return undefined;

  const args = DeepAgentArgsSchema.safeParse(callArgs);
  if (!args.success) return undefined;

  const run = startedRuns.findLast(
    ({ origin }) =>
      origin?.name === args.data.deepAgent && origin.subagent === null,
  );

  return run?.origin == null
    ? undefined
    : { recordId: run.origin.recordId, action: 'started' };
}

/**
 * The record in focus of a conversation: the last successful call of the root about a
 * record — read, created, changed, deleted, or started by a brief — with the time it finished; `null`
 * while the chat has not touched a record. `entries` are the root's whole history, `confirmations` its
 * decision requests, `startedRuns` the root's children in creation order.
 */
export function focusOf(
  entries: readonly HistoryEntry[],
  confirmations: readonly Confirmation[],
  startedRuns: readonly StartedRun[],
): RecordFocus | null {
  for (const entry of [...entries].reverse()) {
    if (entry.kind !== 'tool_result' || entry.content.outcome !== 'success') {
      continue;
    }

    const target = focusTargetOf(entry, confirmations, startedRuns);
    if (target !== undefined) {
      return { ...target, at: entry.content.finishedAt ?? entry.createdAt };
    }
  }

  return null;
}

/**
 * The tools whose successful results `focusOf` reads: the record tools and the tools of the root's
 * `agents.brief` requests, which start a deep agent by its brief.
 */
export function focusTools(confirmations: readonly Confirmation[]): string[] {
  const briefTools = confirmations
    .filter((confirmation) => confirmation.kind === AGENTS_BRIEF_CONFIRMATION)
    .map((confirmation) => confirmation.tool);

  return [
    ...new Set([
      ...Object.keys(RECORD_ID_ACTIONS),
      CREATE_RECORD_TOOL,
      ...briefTools,
    ]),
  ];
}

/** Payloads of the queue messages of an agent (the agents package, `agent/step/deliver.ts`). */
const TextPayloadSchema = z.object({ text: z.string() });

const UserPayloadSchema = TextPayloadSchema.extend({
  trackerTaskId: z.string().optional(),
  fromAssistant: z.literal(true).optional(),
  files: z.array(FileSummarySchema),
  mentions: z.array(MentionSchema),
  context: MessageContextSchema.nullable(),
});

const {
  user_message: userMessage,
  agent_message: agentMessage,
  interrupt,
  retry,
  compact,
  child_waiting: childWaiting,
  conversation_news: conversationNews,
} = AgentMessageKindSchema.enum;

/**
 * Undelivered messages of an agent in queue order: the user's message, the parent's message, and
 * a child's end as a report with the child's description — a background script's title — and status. An
 * `interrupt` is left out: it carries nothing to show, the agent's status already reads "Interrupted"; so is a
 * `retry`, which
 * shows only as the turn running again; so is a `compact`, a command the history's row
 * shows done; so is a subagent's `child_waiting`, which its
 * card shows; so is a followed conversation's `conversation_news`; so is the end of a question: the decision shows
 * it; so is a message a tracker task sent: its instruction shows only on the task's page. `confirmations` —
 * the tree's confirmations, whose ids are the question tasks. Any other kind throws: an agent's queue
 * holds only these eight.
 */
export function toPending(
  messages: readonly StepMessage[],
  views: readonly Pick<AgentsAgentView, 'agentId' | 'description'>[],
  scripts: readonly Pick<BackgroundScript, 'id' | 'title'>[],
  confirmations: readonly Pick<AgentConfirmation, 'decisionId'>[],
): PendingMessage[] {
  const descriptions = new Map([
    ...views.map((view) => [view.agentId, view.description] as const),
    ...scripts.map((script) => [script.id, script.title] as const),
  ]);

  const questions = new Set(
    confirmations.map((confirmation) => confirmation.decisionId),
  );

  const isSentByTask = (message: StepMessage): boolean =>
    message.kind === userMessage &&
    UserPayloadSchema.parse(message.payload).trackerTaskId !== undefined;

  const isQuestionEnd = (message: StepMessage): boolean =>
    message.kind === CHILD_FINISHED_KIND &&
    questions.has(ChildFinishedPayloadSchema.parse(message.payload).taskId);

  return messages
    .filter(
      (message) =>
        message.kind !== interrupt &&
        message.kind !== retry &&
        message.kind !== compact &&
        message.kind !== childWaiting &&
        message.kind !== conversationNews &&
        !isSentByTask(message) &&
        !isQuestionEnd(message),
    )
    .sort((left, right) => left.seq - right.seq)
    .map((message): PendingMessage => {
      const base = {
        messageId: message.messageId,
        createdAt: iso(message.createdAt),
      };

      switch (message.kind) {
        case userMessage: {
          const payload = UserPayloadSchema.parse(message.payload);
          return { ...base, source: 'user', ...shownMessage(payload) };
        }
        case agentMessage:
          return {
            ...base,
            source: 'parent',
            text: TextPayloadSchema.parse(message.payload).text,
          };
        case CHILD_FINISHED_KIND: {
          const notice = ChildFinishedPayloadSchema.parse(message.payload);
          return {
            ...base,
            source: 'report',
            // A child may end before its session is written: the report has no description then.
            agentDescription: descriptions.get(notice.taskId) ?? '',
            status: notice.status,
          };
        }
        default:
          throw new Error(
            `Unknown message kind "${message.kind}" in the queue of an agent`,
          );
      }
    });
}

/** The queue with what the owner sees now of each message's mentions and files. */
export async function shownPending(
  shownMessages: ShownMessages,
  ownerId: string,
  pending: readonly PendingMessage[],
): Promise<PendingMessage[]> {
  const shown = await shownMessages.contents(
    ownerId,
    pending.filter((message) => message.source === 'user'),
  );

  return pending.map((message) =>
    message.source === 'user' ? shown(message) : message,
  );
}

/**
 * The summary of the test run `row` in a view: read from its trainer's
 * successful calls, for the trainer's own page and for the chat that started it.
 */
export async function testRunSummaryOf(
  views: Pick<ViewOperations, 'successfulResults'>,
  training: Pick<TrainingService, 'runSummary'>,
  row: TrainingRow,
  ownerId: string,
): Promise<TestRunSummary> {
  const entries = await views.successfulResults(
    row.id,
    ownerId,
    TEST_RUN_SUMMARY_TOOLS,
  );

  return training.runSummary(row, entries.map(toHistoryEntry));
}
