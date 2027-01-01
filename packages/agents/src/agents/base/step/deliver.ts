import { z } from 'zod';

import {
  AgentMessageKindSchema,
  AGENTS_QUESTION_CONFIRMATION,
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  ConversationNewsSchema,
  FileSummarySchema,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  MentionSchema,
  MessageContextSchema,
  MessageToolSchema,
  RuntimeFailureReasonSchema,
  threadPath,
  type ChildFinishedPayload,
  type ConversationNews,
} from '@overture-os/contracts';
import type {
  StepContext,
  StepMessage,
  Task,
  TaskEndHookInput,
} from '@overture-os/runtime';

import { envelope } from '../../../model';
import {
  agentOwner,
  AgentResultSchema,
  isQuestion,
  isScript,
  ResumeMarkSchema,
  ScriptTaskInputSchema,
  startOfText,
  type NewHistoryEntry,
  type ResumeMark,
  type Session,
} from '../../../session';
import { failureTextOf, scriptEndingOf } from '../../../tools';
import { takesChildReports } from '../../training/mark';
import type { BaseAgent } from '../base-agent';

import { failedEvent } from './step-common';

/** Payloads of the queue messages the package sends. */
const MessagePayloadSchemas = {
  user_message: z.object({
    text: z.string(),
    /** What the user chose for the message, carried into its entry as it is. */
    tools: z.array(MessageToolSchema),
    /** The tracker task that sent the message at its time. */
    trackerTaskId: z.string().optional(),
    /** The user's words, passed on by their personal assistant. */
    fromAssistant: z.literal(true).optional(),
    /** The message's attachments, carried into its entry as they are. */
    files: z.array(FileSummarySchema),
    /** The message's mentions with their snapshots, carried into its entry as they are. */
    mentions: z.array(MentionSchema),
    /** What the user had open, carried into its entry as it is. */
    context: MessageContextSchema.nullable(),
    /** The computer the message was written on, carried into its entry as it is. */
    installationId: z.uuid().nullable(),
  }),
  agent_message: z.object({
    text: z.string(),
    fromAgentId: z.string(),
  }),
  /** A subagent waits for the user: which one and what its first open card asks. */
  child_waiting: z.object({
    agentId: z.string(),
    waitsFor: z.enum(['confirmation', 'answer', 'instructions']),
  }),
  /** What happened in a conversation the assistant follows. */
  conversation_news: z.object({
    news: ConversationNewsSchema,
  }),
} as const;

export type ChildWaitingPayload = z.infer<
  typeof MessagePayloadSchemas.child_waiting
>;

/** What a subagent waits for by the kind of its card: a question card asks an answer, an instructions card a decision on them. */
export function waitsForOf(cardKind: string): ChildWaitingPayload['waitsFor'] {
  if (cardKind === AGENTS_QUESTION_CONFIRMATION) return 'answer';
  if (cardKind === IDENTITY_INSTRUCTIONS_CONFIRMATION) return 'instructions';

  return 'confirmation';
}

const WAITS_FOR_TEXT: Record<ChildWaitingPayload['waitsFor'], string> = {
  confirmation: 'to confirm a call',
  answer: 'to answer its question',
  instructions: 'to decide on proposed instructions',
};

/** The text of the `notice` a parent gets when its subagent waits for the user. */
function childWaitingText(
  { agentId, waitsFor }: ChildWaitingPayload,
  description: string,
): string {
  const name = description === '' ? '' : ` "${description}"`;
  return (
    `Your subagent${name} (agent ${agentId}) is waiting for the user ${WAITS_FOR_TEXT[waitsFor]}. ` +
    'It goes on once the user answers its card; its report comes later.'
  );
}

const NEWS_TEXT: Record<ConversationNews['event'], string> = {
  finished: 'has finished its work: its answer is ready',
  failed: 'has failed',
  needs_decision: 'is waiting for the user to decide on a card in it',
};

/** The text of the `notice` the assistant gets about a conversation it follows. */
function newsText({ conversationId, title, event }: ConversationNews): string {
  const name = title === null ? '' : ` "${title}"`;
  return `The conversation${name} (${threadPath(conversationId)}) ${NEWS_TEXT[event]}.`;
}

const {
  user_message: userMessage,
  agent_message: agentMessage,
  interrupt,
  retry,
  compact,
  child_waiting: childWaiting,
  conversation_news: conversationNews,
} = AgentMessageKindSchema.enum;

/** A message of an agent's queue with its payload parsed; an agent's queue holds only these eight kinds. */
const QueueMessageSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal(userMessage),
    payload: MessagePayloadSchemas.user_message,
    createdAt: z.date(),
  }),
  z.object({
    kind: z.literal(agentMessage),
    payload: MessagePayloadSchemas.agent_message,
  }),
  z.object({
    kind: z.literal(CHILD_FINISHED_KIND),
    payload: ChildFinishedPayloadSchema,
  }),
  z.object({
    kind: z.literal(childWaiting),
    payload: MessagePayloadSchemas.child_waiting,
  }),
  z.object({
    kind: z.literal(conversationNews),
    payload: MessagePayloadSchemas.conversation_news,
  }),
  z.object({ kind: z.enum([interrupt, retry, compact]) }),
]);

const ResumeCarrierSchema = z.object({ resume: ResumeMarkSchema.optional() });

/** The `resume` mark of a message, if it carries one: a message of the user or of an agent, a `compact` or news. */
export function resumeMarkOf(message: StepMessage): ResumeMark | undefined {
  return ResumeCarrierSchema.parse(message.payload).resume;
}

/** The user's message in the queue as he sent it; `undefined` — a message of another kind. */
export function userMessageOf(
  message: Pick<StepMessage, 'kind' | 'payload'>,
): z.infer<typeof MessagePayloadSchemas.user_message> | undefined {
  return message.kind === userMessage
    ? MessagePayloadSchemas.user_message.parse(message.payload)
    : undefined;
}

async function childReport(
  agent: Pick<BaseAgent, 'messageRows'>,
  notice: ChildFinishedPayload,
  { description, startCallId }: Pick<Session, 'description' | 'startCallId'>,
): Promise<NewHistoryEntry> {
  if (startCallId === null) {
    throw new Error(`Child ${notice.taskId} was started by no call`);
  }

  const result =
    notice.status === 'completed'
      ? AgentResultSchema.parse(notice.result)
      : null;

  return {
    kind: 'child_report',
    content: {
      agentId: notice.taskId,
      callId: startCallId,
      description,
      status: notice.status,
      reason: notice.failure?.reason ?? null,
      message:
        notice.failure === undefined
          ? null
          : failureTextOf(notice.failure.message),
      text: result?.report ?? null,
      document: result?.document ?? null,
      toolCalls: await agent.messageRows.toolCallCount(notice.taskId),
      durationMs: notice.durationMs,
    },
  };
}

/** The entry of a child's end: the report of an agent, the notice of a script, nothing of a question. */
async function childEnd(
  agent: Pick<BaseAgent, 'messageRows' | 'tasks' | 'scriptChanges'>,
  ctx: Pick<StepContext, 'taskId' | 'ownerId' | 'type' | 'input'>,
  notice: ChildFinishedPayload,
  session: Session | undefined,
): Promise<NewHistoryEntry[]> {
  if (session !== undefined) {
    return takesChildReports(ctx)
      ? [await childReport(agent, notice, session)]
      : [];
  }

  const task = await agent.tasks.get(notice.taskId, agentOwner(ctx));
  return isScript(task)
    ? [await scriptNotice(agent, ctx.taskId, task, notice)]
    : [];
}

/** The longest answers of one list call delivered together, in characters. */
const TASK_TABLE_MAX_CHARS = 20_000;

/**
 * The entries with the answers of each list call cut to an equal part of its table; a cut one ends with an ellipsis, and
 * its whole text stays the result of its subagent. Only a list call starts several children, so a report alone of its
 * call goes whole.
 */
function withSharedTable(entries: readonly NewHistoryEntry[]) {
  const reportsOf = new Map<string, number>();

  for (const entry of entries) {
    if (entry.kind !== 'child_report') continue;

    const { callId } = entry.content;
    reportsOf.set(callId, (reportsOf.get(callId) ?? 0) + 1);
  }

  return entries.map((entry): NewHistoryEntry => {
    if (entry.kind !== 'child_report' || entry.content.text === null) {
      return entry;
    }

    const { callId, text } = entry.content;
    const reports = reportsOf.get(callId) ?? 1;
    return reports === 1
      ? entry
      : {
          ...entry,
          content: {
            ...entry.content,
            text: startOfText(text, Math.floor(TASK_TABLE_MAX_CHARS / reports)),
          },
        };
  });
}

/**
 * The `notice` of a background script's end: its title, its outcome and what a call's result would say, the script's
 * external changes included, in the data envelope — a script's title and result are text a model or a server wrote.
 */
async function scriptNotice(
  agent: Pick<BaseAgent, 'scriptChanges'>,
  agentId: string,
  task: Pick<Task, 'taskId' | 'input'>,
  notice: ChildFinishedPayload,
): Promise<NewHistoryEntry> {
  const { title, callId } = ScriptTaskInputSchema.parse(task.input);

  const {
    outcome,
    interruption,
    text: ended,
  } = scriptEndingOf({
    status: notice.status,
    result: notice.result ?? null,
    failure: notice.failure ?? null,
  });

  const text = await agent.scriptChanges.after(ended, {
    taskId: agentId,
    callId,
  });

  const ending =
    interruption === undefined ? outcome : `${outcome} (${interruption})`;

  return {
    kind: 'notice',
    content: {
      text: `A script of yours that ran in the background has ended.\n${envelope(
        'background script',
        notice.taskId,
        `Script "${title}" ended: ${ending}.\n${text === '' ? '(no result)' : text}`,
      )}`,
      scriptId: notice.taskId,
    },
  };
}

/**
 * The history entries of the messages a step delivers, in queue order, each kind with its source tag: `user_message` of
 * the user, `agent_message` with the parent's `agentId`, and the runtime's `child_finished` as a `child_report` with
 * the child's description, tool call count, duration and the failure's text cut for the model. An `interrupt` writes
 * nothing here: the step writes the `interrupted` event; nor does a `retry`, which only wakes a failed root to run its
 * turn again; nor does a `compact`, the user's command the step carries out by compacting; nor does the
 * `child_finished` of a question: the tool step reads the answer, and a stopped question has none. The end of a background
 * script is a `notice` with its outcome, not a report. A training's conversation takes no `child_report`
 * (`takesChildReports`). A subagent's `child_waiting` is a `notice` naming it and what it waits for. A
 * `conversation_news` is a `notice` with the news. A question and a script have no session, so only a child without one
 * is read from the runtime. The reports of one list call share the length of its table (`withSharedTable`). Any other kind throws: the queue of an agent holds only these eight.
 */
export async function entriesOf(
  agent: Pick<
    BaseAgent,
    'sessions' | 'messageRows' | 'tasks' | 'scriptChanges'
  >,
  ctx: Pick<StepContext, 'taskId' | 'ownerId' | 'type' | 'input' | 'messages'>,
): Promise<NewHistoryEntry[]> {
  const messages = ctx.messages.map((message) =>
    QueueMessageSchema.parse(message),
  );

  const children = await agent.sessions.getMany(
    messages.flatMap((message) => {
      if (message.kind === CHILD_FINISHED_KIND) return [message.payload.taskId];
      if (message.kind === childWaiting) return [message.payload.agentId];

      return [];
    }),
  );

  const entries: NewHistoryEntry[] = [];

  for (const message of messages) {
    if (message.kind === userMessage) {
      const {
        text,
        tools,
        trackerTaskId,
        fromAssistant,
        files,
        mentions,
        context,
        installationId,
      } = message.payload;

      entries.push({
        kind: 'user_message',
        content: {
          text,
          tools,
          ...(trackerTaskId === undefined ? {} : { trackerTaskId }),
          ...(fromAssistant === undefined ? {} : { fromAssistant }),
          // The time the message waited in the queue from.
          sentAt: message.createdAt.toISOString(),
          files,
          mentions,
          context,
          installationId,
        },
      });
    } else if (message.kind === agentMessage) {
      const { text, fromAgentId } = message.payload;

      entries.push({
        kind: 'agent_message',
        content: { text, agentId: fromAgentId },
      });
    } else if (message.kind === CHILD_FINISHED_KIND) {
      const notice = message.payload;
      const child = children.get(notice.taskId);

      entries.push(...(await childEnd(agent, ctx, notice, child)));
    } else if (message.kind === childWaiting) {
      const notice = message.payload;
      const description = children.get(notice.agentId)?.description ?? '';

      entries.push({
        kind: 'notice',
        content: { text: childWaitingText(notice, description) },
      });
    } else if (message.kind === conversationNews) {
      const { news } = message.payload;

      entries.push({
        kind: 'notice',
        content: { text: newsText(news), news },
      });
    }
  }

  return withSharedTable(entries);
}

/**
 * Keeps the messages an agent's end took from its queue: a step that failed or was lost wrote none of them, so
 * the end appends their entries in its own transaction. No call is closed here, so a finished subagent of a
 * procedure's operation is reported by its own `child_report`. A failure the runtime wrote ends the turn with its `failed`
 * event after them; an agent's own failure has written its event in its step.
 */
export async function writeDelivered(
  agent: Pick<
    BaseAgent,
    'sessions' | 'messageRows' | 'tasks' | 'scriptChanges'
  > & {
    readonly history: Pick<BaseAgent['history'], 'append'>;
  },
  end: Pick<
    TaskEndHookInput,
    'taskId' | 'rootId' | 'ownerId' | 'status' | 'failure' | 'delivered'
  >,
): Promise<void> {
  const { taskId, ownerId, delivered } = end;
  const failure = RuntimeFailureReasonSchema.safeParse(end.failure?.reason);
  if (delivered.length > 0) {
    const { type, input } = await agent.tasks.get(taskId, agentOwner(end));

    await agent.history.append(
      taskId,
      await entriesOf(agent, {
        taskId,
        ownerId,
        type,
        input,
        messages: delivered,
      }),
    );
  }
  if (failure.success) {
    await agent.history.append(taskId, [failedEvent(failure.data, null)]);
  }
}

/**
 * Whether the step's messages hold more than an `interrupt`: a question's `child_finished` is no more than it
 * (the tool step reads the answer), so an interrupt with it still only closes the calls and waits. Nor is a
 * `compact`, a command and not a message to the agent: it leaves the `interrupted` mark.
 */
export async function hasOtherMessages(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: Pick<StepContext, 'taskId' | 'ownerId' | 'messages'>,
): Promise<boolean> {
  for (const message of ctx.messages) {
    if (message.kind === interrupt || message.kind === compact) continue;
    if (message.kind !== CHILD_FINISHED_KIND) return true;

    const { taskId } = ChildFinishedPayloadSchema.parse(message.payload);
    if (!isQuestion(await agent.tasks.get(taskId, agentOwner(ctx)))) {
      return true;
    }
  }

  return false;
}

/**
 * Whether the step's messages start a turn: a message of the user — a `user_message` —
 * the user's `retry` of a failed turn or news of a followed conversation; a `compact` starts none.
 */
export function startsTurn(messages: readonly StepMessage[]): boolean {
  return messages.some(
    ({ kind }) =>
      kind === userMessage || kind === retry || kind === conversationNews,
  );
}

/** Whether the step's messages tell only of children and scripts that were stopped: nobody waits for a word about them. */
export function onlyStoppedWork(messages: readonly StepMessage[]): boolean {
  return (
    messages.length > 0 &&
    messages.every(
      (message) =>
        message.kind === CHILD_FINISHED_KIND &&
        ChildFinishedPayloadSchema.parse(message.payload).status === 'stopped',
    )
  );
}

/** The turn counter of a chat after the step's messages are delivered: a turn's start resets it. */
export function chatTurns(
  turns: number,
  messages: readonly StepMessage[],
): number {
  return startsTurn(messages) ? 0 : turns;
}
