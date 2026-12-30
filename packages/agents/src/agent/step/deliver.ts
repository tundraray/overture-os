import {
  AGENTS_QUESTION_CONFIRMATION,
  AgentMessageKindSchema,
  CHILD_FINISHED_KIND,
  type ChildFinishedPayload,
  ChildFinishedPayloadSchema,
  MessageToolSchema,
  DocumentRefSchema,
  RuntimeFailureReasonSchema,
  FileSummarySchema,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  MentionSchema,
  MessageContextSchema,
  ScheduleMarkSchema,
} from '@overture-os/contracts';
import type { Logger } from '@overture-os/common';
import type { RuntimeInboxRepository } from '@overture-os/db';
import type {
  StepContext,
  StepMessage,
  Task,
  TaskEndHookInput,
} from '@overture-os/runtime';
import { z } from 'zod';

import { failureTextOf } from '../../tools/tool-runner';
import { type ResumeMark, ResumeMarkSchema } from '../../session/resume';
import type { NewHistoryEntry } from '../../session/history';
import {
  type ActionCall,
  ActionCallSchema,
} from '../../session/history-entries';
import { scriptEndingOf } from '../../session/script-ending';
import {
  isQuestion,
  isScript,
  ScriptTaskInputSchema,
} from '../../session/task-tree';
import { envelope } from '../../model/provider-messages';
import { takesChildReports } from '../../training/training-tree';
import type { BaseAgent } from '../base-agent';
import { agentOwner } from '../agent-state';
import { failedEvent } from './step-common';

/** Payloads of the queue messages the package sends (plan Notes 3). */
const MessagePayloadSchemas = {
  user_message: z.object({
    text: z.string(),
    /** What the user chose for the message, carried into its entry as it is. */
    tools: z.array(MessageToolSchema),
    /** The schedule that sent the message (schedules KD-5). */
    schedule: ScheduleMarkSchema.optional(),
    /** The message's attachments, carried into its entry as they are (conversation-files KD-2). */
    files: z.array(FileSummarySchema),
    /** The message's mentions with their snapshots, carried into its entry as they are (composer-context KD-1). */
    mentions: z.array(MentionSchema),
    /** What the user had open, carried into its entry as it is. */
    context: MessageContextSchema.nullable(),
    /** The computer the message was written on, carried into its entry as it is. */
    installationId: z.uuid().nullable(),
    resume: ResumeMarkSchema.optional(),
  }),
  agent_message: z.object({
    text: z.string(),
    fromAgentId: z.string(),
    resume: ResumeMarkSchema.optional(),
  }),
  /** The user's command to compact the root's history (context-compaction KD-8): only the `resume` mark. */
  compact: z.object({
    resume: ResumeMarkSchema.optional(),
  }),
  /** The user pressed the button of a plugin's changing action: the call the next step opens. */
  action_call: z.object({
    call: ActionCallSchema,
    resume: ResumeMarkSchema.optional(),
  }),
  /** A subagent waits for the user (turn-context KD-6): which one and what its first open card asks. */
  child_waiting: z.object({
    agentId: z.string(),
    waitsFor: z.enum(['confirmation', 'answer', 'instructions']),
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

/** The text of the `notice` a parent gets when its subagent waits for the user (turn-context KD-6). */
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

/**
 * The `complete` result of an agent: its last answer and, for a deep agent, its report document; `null` for
 * every other agent (self-learning design-notepad.md KD-4).
 */
const AgentResultSchema = z.object({
  report: z.string(),
  document: DocumentRefSchema.nullable(),
});

/** The report of a completed agent task, from its result. */
export function reportOf(result: unknown): string {
  return AgentResultSchema.parse(result).report;
}

const {
  user_message: userMessage,
  agent_message: agentMessage,
  interrupt,
  retry,
  compact,
  child_waiting: childWaiting,
  action_call: actionCall,
} = AgentMessageKindSchema.enum;

/** The `resume` mark of a message, if it carries one: a message of the user, of an agent, a `compact` or a press. */
export function resumeMarkOf(message: StepMessage): ResumeMark | undefined {
  if (message.kind === userMessage) {
    return MessagePayloadSchemas.user_message.parse(message.payload).resume;
  }
  if (message.kind === agentMessage) {
    return MessagePayloadSchemas.agent_message.parse(message.payload).resume;
  }
  if (message.kind === compact) {
    return MessagePayloadSchemas.compact.parse(message.payload).resume;
  }
  if (message.kind === actionCall) {
    return MessagePayloadSchemas.action_call.parse(message.payload).resume;
  }
  return undefined;
}

/** The user's message in the queue as he sent it; `undefined` — a message of another kind. */
export function userMessageOf(
  message: Pick<StepMessage, 'kind' | 'payload'>,
): z.infer<typeof MessagePayloadSchemas.user_message> | undefined {
  return message.kind === userMessage
    ? MessagePayloadSchemas.user_message.parse(message.payload)
    : undefined;
}

/** The call a press in the queue asks for; `undefined` — a message of another kind. */
export function pressedCallOf(
  message: Pick<StepMessage, 'kind' | 'payload'>,
): ActionCall | undefined {
  return message.kind === actionCall
    ? MessagePayloadSchemas.action_call.parse(message.payload).call
    : undefined;
}

/**
 * How many of the step's messages came before its last `interrupt`, that one included: a press among them is
 * interrupted with the turn, one after them runs.
 */
export const interruptedCount = (messages: readonly StepMessage[]): number =>
  messages.findLastIndex(({ kind }) => kind === interrupt) + 1;

/** The calls of the presses the step's `interrupt` came after: they end with the turn and never run. */
export function interruptedPresses(
  messages: readonly StepMessage[],
): ActionCall[] {
  return messages
    .slice(0, interruptedCount(messages))
    .flatMap((message) => pressedCallOf(message) ?? []);
}

/** Whether the message is a press of a button. */
export const isPress = ({ kind }: Pick<StepMessage, 'kind'>): boolean =>
  kind === actionCall;

/** Whether the step takes a press it is to run. */
export function takesPress(messages: readonly StepMessage[]): boolean {
  return messages.slice(interruptedCount(messages)).some(isPress);
}

async function childReport(
  agent: Pick<BaseAgent, 'messageRows'>,
  notice: ChildFinishedPayload,
  description: string,
): Promise<NewHistoryEntry> {
  const result =
    notice.status === 'completed'
      ? AgentResultSchema.parse(notice.result)
      : null;
  return {
    kind: 'child_report',
    content: {
      agentId: notice.taskId,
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

/**
 * The `notice` of a background script's end: its title, its outcome and what a call's result would say, in the data
 * envelope — a script's title and result are text a model or a server wrote.
 */
function scriptNotice(
  task: Pick<Task, 'taskId' | 'input'>,
  notice: ChildFinishedPayload,
): NewHistoryEntry {
  const { title } = ScriptTaskInputSchema.parse(task.input);
  const { outcome, interruption, text } = scriptEndingOf({
    status: notice.status,
    result: notice.result ?? null,
    failure: notice.failure ?? null,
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
    },
  };
}

/**
 * The history entries of the messages a step delivers, in queue order, each kind with its source tag
 * (design-agents.md): `user_message` of the user, `agent_message` with the
 * parent's `agentId`, and the runtime's `child_finished` as a `child_report` with the child's
 * description, tool call count, duration and the failure's text cut for the model (data-model
 * design-runtime.md). An `interrupt` writes nothing here: the step writes the
 * `interrupted` event (KD-3); nor does a `retry`, which only wakes a failed root to run its turn again (turn-context
 * KD-5); nor does a `compact`, the user's command the step carries out by compacting (context-compaction KD-9);
 * nor does the `child_finished` of a child whose `task` call this step closes
 * (`closedChildren`): the call's result already carries it; nor that of a question (KD-3): the tool step
 * reads the answer, and a stopped question has none. The end of a background script is a `notice` with its outcome,
 * not a report. A training's conversation takes no `child_report` (`takesChildReports`). A subagent's `child_waiting` is a `notice` naming it and what
 * it waits for. A press of a button is an `action_call`; one an `interrupt` came after is not among the entries: the
 * step's prelude opens and closes it. A question and a script have no session, so only a
 * child without one is read from the runtime. Any other kind throws: the queue of an agent holds only these eight.
 */
export async function entriesOf(
  agent: Pick<BaseAgent, 'sessions' | 'messageRows' | 'tasks'>,
  ctx: Pick<StepContext, 'taskId' | 'ownerId' | 'type' | 'input' | 'messages'>,
  closedChildren: ReadonlySet<string> = new Set(),
): Promise<NewHistoryEntry[]> {
  const { messages } = ctx;
  const reports = takesChildReports(ctx);
  const notices = new Map<string, ChildFinishedPayload>();
  for (const message of messages) {
    if (message.kind === CHILD_FINISHED_KIND) {
      notices.set(
        message.messageId,
        ChildFinishedPayloadSchema.parse(message.payload),
      );
    }
  }
  const waiting = new Map<string, ChildWaitingPayload>();
  for (const message of messages) {
    if (message.kind === childWaiting) {
      waiting.set(
        message.messageId,
        MessagePayloadSchemas.child_waiting.parse(message.payload),
      );
    }
  }
  const children = await agent.sessions.getMany([
    ...[...notices.values()].map((notice) => notice.taskId),
    ...[...waiting.values()].map((notice) => notice.agentId),
  ]);

  const interruptedThrough = interruptedCount(messages);
  const entries: NewHistoryEntry[] = [];
  for (const [index, message] of messages.entries()) {
    if (message.kind === userMessage) {
      const {
        text,
        tools,
        schedule,
        files,
        mentions,
        context,
        installationId,
      } = MessagePayloadSchemas.user_message.parse(message.payload);
      entries.push({
        kind: 'user_message',
        content: {
          text,
          tools,
          schedule: schedule ?? null,
          // The time the message waited in the queue from (turn-context KD-1, AC-01.2).
          sentAt: message.createdAt.toISOString(),
          files,
          mentions,
          context,
          installationId,
        },
      });
    } else if (message.kind === agentMessage) {
      const { text, fromAgentId } = MessagePayloadSchemas.agent_message.parse(
        message.payload,
      );
      entries.push({
        kind: 'agent_message',
        content: { text, agentId: fromAgentId },
      });
    } else if (message.kind === CHILD_FINISHED_KIND) {
      const notice = notices.get(message.messageId);
      if (notice === undefined)
        throw new Error(`Notice ${message.messageId} was not parsed`);
      if (closedChildren.has(notice.taskId)) continue;
      const child = children.get(notice.taskId);
      if (child === undefined) {
        const task = await agent.tasks.get(notice.taskId, agentOwner(ctx));
        if (isQuestion(task)) continue;
        if (isScript(task)) {
          entries.push(scriptNotice(task, notice));
          continue;
        }
      }
      if (!reports) continue;
      // An agent child has its session from its creation (KD-8); a question and a script, which have none, were
      // taken above; a child without a session would still be reported, without a description.
      entries.push(await childReport(agent, notice, child?.description ?? ''));
    } else if (message.kind === childWaiting) {
      const notice = waiting.get(message.messageId);
      if (notice === undefined)
        throw new Error(`Notice ${message.messageId} was not parsed`);
      const description = children.get(notice.agentId)?.description ?? '';
      entries.push({
        kind: 'notice',
        content: { text: childWaitingText(notice, description) },
      });
    } else if (message.kind === actionCall) {
      if (index < interruptedThrough) continue;
      const { call } = MessagePayloadSchemas.action_call.parse(message.payload);
      entries.push({
        kind: 'action_call',
        content: { source: 'button', call },
      });
    } else if (
      message.kind !== interrupt &&
      message.kind !== retry &&
      message.kind !== compact
    ) {
      throw new Error(
        `Unknown message kind "${message.kind}" in the queue of an agent`,
      );
    }
  }
  return entries;
}

/**
 * Keeps the messages an agent's end took from its queue: a step that failed or was lost wrote none of them, so
 * the end appends their entries in its own transaction. No call is closed here, so a finished subagent of an
 * open `task` call is reported by its own `child_report`. A failure the runtime wrote ends the turn with its `failed`
 * event after them; an agent's own failure has written its event in its step.
 * A conversation that is stopped or fails takes the presses of buttons still in its queue off it, and any agent so ended
 * has its open calls of plugins' actions closed, so no later step runs them and each has its audit record at once.
 */
export async function writeDelivered(
  agent: Pick<BaseAgent, 'sessions' | 'messageRows' | 'tasks'> & {
    readonly history: Pick<BaseAgent['history'], 'append'>;
    readonly callRecords: Pick<BaseAgent['callRecords'], 'closeActions'>;
    readonly inboxRows: Pick<
      RuntimeInboxRepository,
      'listPending' | 'markDelivered'
    >;
    readonly logger: Logger;
  },
  end: Pick<
    TaskEndHookInput,
    | 'taskId'
    | 'rootId'
    | 'parentId'
    | 'ownerId'
    | 'status'
    | 'failure'
    | 'delivered'
  >,
): Promise<void> {
  const { taskId, ownerId, delivered, status } = end;
  const failure = RuntimeFailureReasonSchema.safeParse(end.failure?.reason);
  // Only a conversation's root has buttons.
  const queued =
    end.parentId === null && status !== 'completed'
      ? (await agent.inboxRows.listPending(taskId)).filter(
          ({ kind }) => kind === actionCall,
        )
      : [];
  // Without the interrupts every press is written open, and the end closes it below.
  const messages = [...delivered, ...queued].filter(
    ({ kind }) => kind !== interrupt,
  );
  if (messages.length > 0) {
    const { type, input } = await agent.tasks.get(taskId, agentOwner(end));
    await agent.history.append(
      taskId,
      await entriesOf(agent, { taskId, ownerId, type, input, messages }),
    );
  }
  if (queued.length > 0)
    await agent.inboxRows.markDelivered(
      taskId,
      queued.map(({ messageId }) => messageId),
    );
  if (status !== 'completed') {
    const closed = await agent.callRecords.closeActions(
      { agentId: taskId, rootId: end.rootId, ownerId: agentOwner(end) },
      status,
    );
    if (closed.length > 0)
      agent.logger.info('calls of actions closed by the end', {
        taskId,
        ownerId,
        status,
        queued: queued.length,
        callIds: closed.map(({ content }) => content.callId),
        outcomes: closed.map(({ content }) => content.outcome),
      });
  }
  if (failure.success)
    await agent.history.append(taskId, [failedEvent(failure.data, null)]);
}

/**
 * Whether the step's messages hold more than an `interrupt`: a question's `child_finished` is no more than it
 * (the tool step reads the answer), so an interrupt with it still only closes the calls and waits. Nor is a
 * `compact`, a command and not a message to the agent: it leaves the `interrupted` mark. Nor
 * is a press the interrupt closed.
 */
export async function hasOtherMessages(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: Pick<StepContext, 'taskId' | 'ownerId' | 'messages'>,
): Promise<boolean> {
  const interruptedThrough = interruptedCount(ctx.messages);
  for (const [index, message] of ctx.messages.entries()) {
    if (message.kind === interrupt || message.kind === compact) continue;
    if (message.kind === actionCall && index < interruptedThrough) continue;
    if (message.kind !== CHILD_FINISHED_KIND) return true;
    const { taskId } = ChildFinishedPayloadSchema.parse(message.payload);
    if (!isQuestion(await agent.tasks.get(taskId, agentOwner(ctx))))
      return true;
  }
  return false;
}

/**
 * Whether the step's messages start a turn (DC-1, turn-context KD-2): a message of the user — a `user_message` —
 * or the user's `retry` of a failed turn; a `compact` starts none (context-compaction KD-9).
 */
export function startsTurn(messages: readonly StepMessage[]): boolean {
  return messages.some(
    (message) => message.kind === userMessage || message.kind === retry,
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

/** The turn counter of a chat after the step's messages are delivered (DC-1): a turn's start resets it. */
export function chatTurns(
  turns: number,
  messages: readonly StepMessage[],
): number {
  return startsTurn(messages) ? 0 : turns;
}
