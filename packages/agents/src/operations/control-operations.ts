import type { Logger } from '@overture-os/common';
import {
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  AgentMessageKindSchema,
  AskUserArgsSchema,
  answersMismatch,
  isRetryable,
  McpConnectCardSchema,
  type QuestionAnswer,
  type DecisionResponse,
  TaskStatusSchema,
  WaitReasonSchema,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  MessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  Inbox,
  type Task,
  TaskControl,
  type TaskFailure,
  withTxRetry,
} from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { AGENTS_LOGGER } from '../agents.tokens';
import { AgentsError } from '../errors';
import { McpAccounts } from '../mcp/mcp-accounts';
import { connectMismatch } from '../tools/connect-server';
import { hasOpenDelegation } from '../session/call-state';
import { signalConversation } from '../session/conversation-signal';
import { History } from '../session/history';
import { messagePayload } from '../session/resume';
import { type RootSession, toRootSession } from '../session/sessions';
import { OwnTools } from '../agent/own-tools';
import { RuntimeTools } from '../tools/agents/runtime-tools';
import { ToolRegistry } from '../tools/tool-registry';
import type {
  AgentRef,
  ResolveConfirmationRequest,
  SendRequest,
} from './agent-sessions';
import {
  agentNotFound,
  agentTask,
  asAgent,
  type ConfirmationPayloadSchema,
  createLogged,
  parentOf,
  QuestionInputSchema,
} from './operation-support';
import { isQuestion } from '../session/task-tree';
import { inTrainingTree } from '../training/training-tree';

const { waiting, stopped, failed } = TaskStatusSchema.enum;
const {
  user_message: userMessage,
  interrupt,
  retry,
  compact,
} = AgentMessageKindSchema.enum;

/** The card of a changing MCP tool: the plain tool confirmation with a server. */
function isMcpCard(card: z.infer<typeof QuestionInputSchema>): boolean {
  return (
    card.kind === AGENTS_TOOL_CONFIRMATION &&
    card.payload.server !== null &&
    card.payload.server !== ''
  );
}

/**
 * Why `answers` do not fit the open card (agent-guidance DC-1), `null` when they do: a card of another kind has
 * no questions, so any answers miss it.
 */
function answersMismatchOf(
  card: z.infer<typeof QuestionInputSchema>,
  answers: readonly QuestionAnswer[],
): string | null {
  if (card.kind !== AGENTS_QUESTION_CONFIRMATION)
    return `answers on a ${card.kind} card`;
  const { questions } = AskUserArgsSchema.parse(card.payload.content);
  return answersMismatch(questions, answers);
}

/**
 * Place 5 of the training-tree mark (self-learning design-training.md KD-3; trainer-continue design-server.md, KD-1): a
 * message or a retry reaches only a training tree's root — the trainer; whether its conversation takes one is
 * `apps/api`'s rule, checked before. Any other task of the tree answers as a missing agent.
 */
async function trainingTreeMember(
  tasks: Pick<TaskControl, 'get'>,
  task: Task,
): Promise<boolean> {
  return task.taskId !== task.rootId && inTrainingTree(tasks, task);
}

/**
 * The operations that change a live agent or its conversation: a message, an interrupt, a stop, the decision
 * of a confirmation, and the root session's place, title and deletion.
 */
@Injectable()
export class ControlOperations {
  private readonly logger: Logger;
  private readonly logged: ReturnType<typeof createLogged>;

  constructor(
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    @Inject(TaskControl)
    private readonly tasks: Pick<
      TaskControl,
      'get' | 'interrupt' | 'stop' | 'deleteTree' | 'answer'
    >,
    @Inject(Inbox)
    private readonly inbox: Pick<Inbox, 'enqueue' | 'insertMessage'>,
    /** The tool of a confirmation by its name, in any of the three groups: whether it allows editing its arguments. */
    @Inject(RuntimeTools)
    private readonly runtimeTools: Pick<RuntimeTools, 'toolOf'>,
    @Inject(OwnTools) private readonly ownTools: Pick<OwnTools, 'toolOf'>,
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'toolOf'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
    @Inject(Db) private readonly db: Db,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(History) private readonly history: Pick<History, 'visible'>,
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<
      MessagesRepository,
      'answeredSinceCompaction'
    >,
    /** The employee's token from a connection card goes to his account (personal-token DC-3). */
    @Inject(McpAccounts)
    private readonly accounts: Pick<McpAccounts, 'saveToken'>,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
    this.logged = createLogged(this.logger);
  }

  /**
   * Puts the employee's message in the agent's queue; a schedule's message carries its mark (schedules KD-5).
   * Inside a transaction the caller opened the message joins it (the queue's `withTxRetry` catches nothing
   * there), so the caller's other writes and the message commit together (KD-2).
   */
  send({
    agentId,
    ownerId,
    text,
    record,
    schedule,
    plan,
    files = [],
    mentions = [],
  }: SendRequest): Promise<{ messageId: string }> {
    return this.logged(
      'send',
      {
        agentId,
        ownerId,
        recordId: record?.id ?? null,
        scheduleId: schedule?.scheduleId ?? null,
        plan: plan ?? false,
        fileIds: files.map((file) => file.id),
        mentions: mentions.length,
      },
      async () => {
        const target = await agentTask(this.tasks, agentId, ownerId);
        if (await trainingTreeMember(this.tasks, target))
          throw agentNotFound(agentId);
        // Notes 5: a message to a stopped agent carries the `resume` mark; the window between this
        // read and the write is a known low risk.
        const parent =
          target.status === stopped
            ? await parentOf(this.tasks, target, ownerId)
            : null;
        const { messageId } = await asAgent(
          this.inbox.enqueue({
            recipientId: agentId,
            ownerId,
            kind: userMessage,
            payload: {
              ...messagePayload(text, target, parent),
              ...(record === undefined ? {} : { record }),
              ...(schedule === undefined ? {} : { schedule }),
              ...(plan === undefined ? {} : { plan }),
              files,
              mentions,
            },
            revive: true,
          }),
        );
        return { messageId };
      },
      ({ messageId }) => ({ messageId }),
    );
  }

  /**
   * Retries the failed turn of a conversation's root (turn-context KD-5, Flow 3): the `retry` message with `revive` wakes
   * the root as a new message would, and writes no history entry. `RETRY_NOT_AVAILABLE` unless the root was retryable
   * (`isRetryable`) in the row the message's insert held, and the message woke it: a second retry or a message that came
   * first has woken the root already, so the whole transaction rolls back (AC-04.3, AC-04.4).
   * In a training tree only its root is retried, as on `send` (trainer-continue design-server.md, KD-1).
   */
  retry({ agentId, ownerId }: AgentRef): Promise<void> {
    const notAvailable = (): AgentsError =>
      new AgentsError(
        'RETRY_NOT_AVAILABLE',
        `The turn of ${agentId} cannot be retried`,
      );
    return this.logged('retry', { agentId, ownerId }, () =>
      asAgent(
        withTxRetry(
          {
            db: this.db,
            logger: this.logger,
            operation: 'agents.retry',
            taskId: agentId,
          },
          async () => {
            const root = await agentTask(this.tasks, agentId, ownerId);
            if (await trainingTreeMember(this.tasks, root))
              throw agentNotFound(agentId);
            const { held, woken } = await this.inbox.insertMessage({
              recipientId: agentId,
              ownerId,
              kind: retry,
              payload: {},
              revive: true,
            });
            const failure = held.failure as TaskFailure | null;
            if (
              !woken ||
              !isRetryable({
                status: held.status,
                failureReason: failure?.reason ?? null,
              })
            )
              throw notAvailable();
          },
        ),
      ),
    );
  }

  /**
   * Puts the employee's command to compact the history in the queue of a conversation's root (context-compaction
   * KD-8, Flow 4): the `compact` message with `revive` wakes the root as a new message would and writes no history
   * entry; to a stopped root it carries the `resume` mark, as the employee's message does. `COMPACT_NOT_AVAILABLE`
   * unless the message woke the root and the row its insert held was not `failed`: a working root, one waiting on a
   * card, or one a message woke first stays as it is, and the whole transaction rolls back with the message. Nor
   * when the root has no model answer since its last compaction or a sent `task` call still open.
   * In a training tree only its root takes it, as on `send`.
   */
  compact({ agentId, ownerId }: AgentRef): Promise<void> {
    const notAvailable = (): AgentsError =>
      new AgentsError(
        'COMPACT_NOT_AVAILABLE',
        `The history of ${agentId} cannot be compacted now`,
      );
    return this.logged('compact', { agentId, ownerId }, () =>
      asAgent(
        withTxRetry(
          {
            db: this.db,
            logger: this.logger,
            operation: 'agents.compact',
            taskId: agentId,
          },
          async () => {
            const root = await agentTask(this.tasks, agentId, ownerId);
            if (await trainingTreeMember(this.tasks, root))
              throw agentNotFound(agentId);
            // A root has no parent: the mark says only that the root was stopped.
            const { resume } = messagePayload('', root);
            const { held, woken } = await this.inbox.insertMessage({
              recipientId: agentId,
              ownerId,
              kind: compact,
              payload: resume === undefined ? {} : { resume },
              revive: true,
            });
            // The mark is read before the row is held: a root stopped in between would get the message unmarked.
            const markHolds =
              (held.status === stopped) === (resume !== undefined);
            if (!woken || held.status === failed || !markHolds)
              throw notAvailable();
            // Read after the hold: a step cannot add an answer or a `task` call in between. A root waiting for its
            // subagents' `task` call would close the call and resume the turn instead of compacting.
            if (
              !(await this.messageRows.answeredSinceCompaction(agentId)) ||
              hasOpenDelegation(await this.history.visible(agentId))
            )
              throw notAvailable();
          },
        ),
      ),
    );
  }

  /** Marks the agent "interrupted": it closes its open calls and waits for a message (KD-3). */
  interrupt({
    agentId,
    ownerId,
  }: AgentRef): Promise<'interrupted' | 'not_active'> {
    return this.logged(
      'interrupt',
      { agentId, ownerId },
      async () => {
        const task = await agentTask(this.tasks, agentId, ownerId);
        // A free agent (waiting for messages) has no work to cut off: `not_active`, nothing changes (Flow 4).
        if (
          task.status === waiting &&
          task.waitReason === WaitReasonSchema.enum.messages
        )
          return 'not_active';
        // KD-3: the `interrupt` message makes the agent's next step close its calls and wait.
        return asAgent(
          this.tasks.interrupt(agentId, ownerId, {
            kind: interrupt,
            payload: {},
            revive: false,
          }),
        );
      },
      (outcome) => ({ outcome }),
    );
  }

  stop({ agentId, ownerId }: AgentRef): Promise<string[]> {
    return this.logged(
      'stop',
      { agentId, ownerId },
      async () => {
        await agentTask(this.tasks, agentId, ownerId);
        // Flow 7: `tasks.stop` and nothing else; `history` shows the stop records.
        return asAgent(this.tasks.stop(agentId, ownerId));
      },
      (stoppedIds) => ({ stoppedIds }),
    );
  }

  resolveConfirmation({
    decisionId,
    ownerId,
    approve,
    args,
    allowInConversation,
    answers,
    token,
  }: ResolveConfirmationRequest): Promise<
    | DecisionResponse['outcome']
    | 'not_mcp_card'
    | 'answers_mismatch'
    | 'connect_mismatch'
  > {
    return this.logged(
      'resolveConfirmation',
      {
        decisionId,
        ownerId,
        approve,
        withArgs: args !== undefined,
        allowInConversation: allowInConversation === true,
        answers: answers?.length ?? null,
        withToken: token !== undefined,
      },
      async () => {
        // The decision is the answer to a question task (data-model/design-runtime.md, KD-3). The edit is
        // checked only against an open question of this owner. For any other task `tasks.answer` answers
        // `already_answered` (answered or stopped) or `TASK_NOT_FOUND` (missing, another owner's, deleted or
        // not a question) and writes nothing; `TASK_NOT_FOUND` passes through as the runtime's error.
        // The question is read on every decision: a connection card is approved only with a token (DC-3).
        const question = await this.tasks.get(decisionId, ownerId);
        const card =
          question !== undefined && isQuestion(question)
            ? QuestionInputSchema.parse(question.input)
            : undefined;
        // A token on a card that is already closed is still saved (DC-2), so the card's status is not read here.
        const connect =
          card !== undefined
            ? await this.connectDecision(
                decisionId,
                ownerId,
                card,
                approve,
                token,
              )
            : undefined;
        if (connect !== undefined) return connect;
        // The third answer allows a pair, so only a changing MCP tool's card takes it (improvements
        // design-server.md, Contract Definitions «POST /api/decisions/:decisionId»); nothing is written otherwise.
        if (
          allowInConversation === true &&
          card !== undefined &&
          !isMcpCard(card)
        ) {
          return 'not_mcp_card';
        }
        const open = card !== undefined && question?.status === waiting;
        // The answers are checked against the open card's questions before the answer (agent-guidance DC-1).
        const mismatch =
          answers !== undefined && open
            ? answersMismatchOf(card, answers)
            : null;
        if (mismatch !== null) {
          this.logger.info('decision answers rejected', {
            decisionId,
            ownerId,
            reason: mismatch,
          });
          return 'answers_mismatch';
        }
        const edited =
          args !== undefined && open
            ? { args: this.editedArgs(card.payload, args) }
            : {};
        // The tool step reads `{ approve, args?, allowInConversation?, answers? }` from the question's result and
        // the call id from its input.
        const outcome = await this.tasks.answer(decisionId, ownerId, {
          approve,
          ...edited,
          ...(allowInConversation === true
            ? { allowInConversation: true }
            : {}),
          ...(answers === undefined ? {} : { answers }),
        });
        return outcome === 'answered' ? 'resolved' : 'already_resolved';
      },
      (outcome) => ({ outcome }),
    );
  }

  /**
   * A decision that brings a token or answers a connection card, open or closed (personal-token DC-2, DC-3): a
   * decision that does not fit the card is `connect_mismatch`; an approval with a token saves it to the employee's
   * account, which closes his open cards of the server in the same transaction — this one among them while it is
   * open, else `already_resolved`. `undefined` — any other decision (a refusal among them), answered as before; the
   * token never goes into the card's resolution.
   */
  private async connectDecision(
    decisionId: string,
    ownerId: string,
    card: z.infer<typeof QuestionInputSchema>,
    approve: boolean,
    token: string | undefined,
  ): Promise<'resolved' | 'already_resolved' | 'connect_mismatch' | undefined> {
    const isConnect = card.kind === AGENTS_CONNECT_CONFIRMATION;
    if (!isConnect && token === undefined) return undefined;
    const content = isConnect
      ? McpConnectCardSchema.parse(card.payload.content)
      : undefined;
    const mismatch = connectMismatch(
      { kind: card.kind, mode: content?.mode ?? null },
      { approve, withToken: token !== undefined },
    );
    if (mismatch !== null) {
      this.logger.info('decision token rejected', {
        decisionId,
        ownerId,
        reason: mismatch,
      });
      return 'connect_mismatch';
    }
    if (!approve || content === undefined || token === undefined)
      return undefined;
    const closed = await this.accounts.saveToken({
      ownerId,
      server: content.server,
      token,
      source: 'card',
    });
    return closed.includes(decisionId) ? 'resolved' : 'already_resolved';
  }

  /** Moves the owner's root session to the top of the list. */
  touchRoot(rootId: string, ownerId: string): Promise<void> {
    return this.logged('touchRoot', { rootId, ownerId }, () =>
      this.sessionRows.touchRoot(rootId, ownerId),
    );
  }

  /**
   * Sets the title by hand and moves the root session up, with the conversation's `summary` event in the same
   * transaction (live-feed design-server.md, KD-2); `undefined` as in `root`.
   */
  renameRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.logged(
      'renameRoot',
      { rootId, ownerId },
      () =>
        this.writeTitle(rootId, ownerId, () =>
          this.sessionRows.renameRoot(rootId, ownerId, title),
        ),
      (renamed) => ({ found: renamed !== undefined }),
    );
  }

  /**
   * Replaces the title with a generated one and moves the root session up, with `summary` in the same transaction
   * (read-marks KD-5); `undefined` as in `root`, and for a title the owner set by hand.
   */
  retitleRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.logged(
      'retitleRoot',
      { rootId, ownerId },
      () =>
        this.writeTitle(rootId, ownerId, () =>
          this.sessionRows.retitleRoot(rootId, ownerId, title),
        ),
      (retitled) => ({ written: retitled !== undefined }),
    );
  }

  /** One transaction: the title's write, then `summary` and the root as it is now; `undefined` when not written. */
  private writeTitle(
    rootId: string,
    ownerId: string,
    write: () => Promise<boolean>,
  ): Promise<RootSession | undefined> {
    return this.db.transaction(async () => {
      if (!(await write())) return undefined;
      await this.signalSummary(rootId, ownerId);
      const row = await this.sessionRows.root(rootId, ownerId);
      return row === undefined ? undefined : toRootSession(row);
    });
  }

  /** Writes a generated title only into an empty one, with `summary` only when it was written; `true` then. */
  titleRootIfEmpty(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<boolean> {
    return this.logged(
      'titleRootIfEmpty',
      { rootId, ownerId },
      () =>
        this.db.transaction(async () => {
          const written = await this.sessionRows.titleRootIfEmpty(
            rootId,
            ownerId,
            title,
          );
          if (written) await this.signalSummary(rootId, ownerId);
          return written;
        }),
      (written) => ({ written }),
    );
  }

  /**
   * Stops the conversation's tree and marks its runtime tasks deleted (`TaskControl.deleteTree`): the deletion mark
   * lives on the tasks only (KD-2), and from then on the conversation answers as a missing one everywhere. The rows
   * stay. The `deleted` event with the owner goes in the same transaction (live-feed design-server.md, Flow 2); the
   * transaction is opened here under `withTxRetry`, because `deleteTree` repeats nothing inside a caller's one.
   * `AGENT_NOT_FOUND` for a missing, another owner's or an already deleted root.
   */
  deleteRoot(rootId: string, ownerId: string): Promise<void> {
    return this.logged('deleteRoot', { rootId, ownerId }, () =>
      asAgent(
        withTxRetry(
          {
            db: this.db,
            logger: this.logger,
            operation: 'agents.deleteRoot',
            taskId: rootId,
          },
          async () => {
            await this.tasks.deleteTree(rootId, ownerId);
            await signalConversation(this.signals, {
              ownerId,
              event: {
                type: 'change',
                data: { threadId: rootId, kind: 'deleted' },
              },
            });
          },
        ),
      ),
    );
  }

  /** The conversation's list row changed (title or level): its `summary` event to the owner. */
  private signalSummary(rootId: string, ownerId: string): Promise<void> {
    return signalConversation(this.signals, {
      ownerId,
      event: { type: 'change', data: { threadId: rootId, kind: 'summary' } },
    });
  }

  /** The edited arguments parsed by the tool's schema; `INVALID_ARGUMENTS` unless the tool allows the edit. */
  private editedArgs(
    payload: z.infer<typeof ConfirmationPayloadSchema>,
    args: unknown,
  ): unknown {
    // An MCP tool never allows an edit.
    const tool =
      payload.server === null
        ? (this.runtimeTools.toolOf(payload.tool) ??
          this.ownTools.toolOf(payload.tool) ??
          this.registry.toolOf(payload.tool))
        : undefined;
    if (tool?.confirmation?.editableArgs !== true) {
      throw new AgentsError(
        'INVALID_ARGUMENTS',
        `Tool ${payload.tool} does not allow editing its arguments`,
      );
    }
    const parsed = tool.argsSchema.safeParse(args);
    if (!parsed.success) {
      throw new AgentsError(
        'INVALID_ARGUMENTS',
        `Arguments of ${payload.tool} rejected by its schema`,
        {
          cause: parsed.error,
        },
      );
    }
    return parsed.data;
  }
}
