import type { Logger } from '@overture-os/common';
import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_START_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  AgentMessageKindSchema,
  CLI_AGENT_TASK_TYPE,
  CliPermissionSchema,
  type DecisionResponse,
  type FormAnswers,
  FormSchema,
  type FormViolation,
  formViolations,
  McpConnectCardSchema,
  TaskStatusSchema,
  type ToolPair,
  ToolPairSchema,
} from '@overture-os/contracts';
import { interruptActionOf, isRetryable } from './control-rules';
import {
  ConversationsRepository,
  Db,
  MessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  Inbox,
  TaskControl,
  type TaskFailure,
  withTxRetry,
} from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { type AccessAudit, conversationGrantEntry } from '../access-gate';
import { ACCESS_AUDIT, AGENTS_LOGGER } from '../agents.tokens';
import { AgentsError } from '../errors';
import { McpAccounts } from '../mcp/mcp-accounts';
import { connectMismatch } from '../tools/connect-server';
import { hasOpenDelegation } from '../session/call-state';
import { signalConversation } from '../session/conversation-signal';
import { History } from '../session/history';
import { messagePayload } from '../session/resume';

import { OwnTools } from '../agent/own-tools';
import { RuntimeTools } from '../tools/agents/runtime-tools';
import { editedCliStart } from '../tools/agents/start-agent';
import { pluginActionPair } from '../tools/plugin-action';
import { ToolRegistry } from '../tools/tool-registry';
import type {
  AgentRef,
  ResolveConfirmationRequest,
  SendRequest,
} from './agent-sessions';
import {
  agentNotFound,
  agentTask,
  answeredElsewhere,
  asAgent,
  parentOf,
  QuestionInputSchema,
} from './operation-support';
import { STOPPED_BY_USER } from '../session/script-ending';
import { isQuestion, isScript } from '../session/task-tree';
import { trainingMember } from '../training/training-tree';

const { waiting, stopped, failed } = TaskStatusSchema.enum;
const {
  user_message: userMessage,
  interrupt,
  retry,
  compact,
} = AgentMessageKindSchema.enum;

/**
 * The pair the card of a changing MCP tool or of a plugin's changing action asks about, with the command the permission
 * is for; `null` for any other card, which
 * no permission of the conversation can name.
 */
function cardPairOf(
  card: z.infer<typeof QuestionInputSchema>,
): ToolPair | null {
  const { server, tool, command } = card.payload;
  if (card.kind !== AGENTS_TOOL_CONFIRMATION) return null;
  const pair = server === null ? pluginActionPair(tool) : { server, tool };
  return ToolPairSchema.safeParse(pair && { ...pair, command }).data ?? null;
}

/** The card is a request of a CLI whose program offers «allow until the reply ends». */
function offersSession(card: z.infer<typeof QuestionInputSchema>): boolean {
  return (
    card.kind === AGENTS_CLI_PERMISSION_CONFIRMATION &&
    CliPermissionSchema.parse(card.payload.content).session !== 'none'
  );
}

/** The cards whose content is a form the user fills (chat-forms KD-2, KD-4). */
const FORM_CARDS: ReadonlySet<string> = new Set([
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
]);

/** The answers of an accepted server's request sent with none: checked as an empty fill. */
const NO_ANSWERS: FormAnswers = { values: {}, other: {} };

/** The pair the answer «allow in this conversation» allows, and the conversation it allows it to. */
interface AllowedPair {
  readonly rootId: string;
  readonly pair: ToolPair;
}

/**
 * The answer to a user's decision on a card; `allowed` — what «allow in this conversation» asked to allow and whether
 * the conversation's permission changed; `answers_invalid` — the answers fail the check of the card's form;
 * `comment_refused` — a comment on a server's request, which takes none; `session_refused` — «allow until the reply
 * ends» on a card that does not offer it; `other_desktop` — the card is answered on another
 * computer.
 */
type ConfirmationOutcome =
  | {
      readonly outcome:
        | DecisionResponse['outcome']
        | 'not_mcp_card'
        | 'not_question_card'
        | 'connect_mismatch'
        | 'comment_refused'
        | 'session_refused'
        | 'other_desktop';
      readonly allowed?: AllowedPair & { readonly changed: boolean };
    }
  | {
      readonly outcome: 'answers_invalid';
      readonly violations: FormViolation[];
    };

/**
 * The operations that change a live agent: a message, a retry, a compaction, an interrupt, a stop and the decision
 * of a confirmation. The root session's place, title and deletion are `ConversationOperations`.
 */
@Injectable()
export class ControlOperations {
  private readonly logger: Logger;
  constructor(
    @Inject(TaskControl)
    private readonly tasks: Pick<
      TaskControl,
      'get' | 'interrupt' | 'stop' | 'answer' | 'listTree'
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
    @Inject(History) private readonly history: Pick<History, 'visible'>,
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<
      MessagesRepository,
      'answeredSinceCompaction'
    >,
    /** The user's token from a connection card goes to his account (personal-token DC-3). */
    @Inject(McpAccounts)
    private readonly accounts: Pick<McpAccounts, 'saveToken'>,
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'grantTool'
    >,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
  }

  /**
   * Puts the user's message in the agent's queue; a schedule's message carries its mark (schedules KD-5).
   * Inside a transaction the caller opened the message joins it (the queue's `withTxRetry` catches nothing
   * there), so the caller's other writes and the message commit together (KD-2).
   */
  async send({
    agentId,
    ownerId,
    text,
    tools = [],
    schedule,
    files = [],
    mentions = [],
    context,
    installationId,
  }: SendRequest): Promise<{ messageId: string }> {
    const target = await agentTask(this.tasks, agentId, ownerId);
    if (await trainingMember(this.tasks, target)) throw agentNotFound(agentId);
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
          tools,
          ...(schedule === undefined ? {} : { schedule }),
          files,
          mentions,
          context: context ?? null,
          installationId,
        },
        revive: true,
      }),
    );
    return { messageId };
  }

  /**
   * Retries the failed turn of a conversation's root (turn-context KD-5, Flow 3): the `retry` message with `revive` wakes
   * the root as a new message would, and writes no history entry. `RETRY_NOT_AVAILABLE` unless the root was retryable
   * (`isRetryable`) in the row the message's insert held, and the message woke it: a second retry or a message that came
   * first has woken the root already, so the whole transaction rolls back (AC-04.3, AC-04.4).
   * In a training tree only its root is retried, as on `send` (trainer-continue design-server.md, KD-1).
   */
  async retry({ agentId, ownerId }: AgentRef): Promise<void> {
    const notAvailable = (): AgentsError =>
      new AgentsError(
        'RETRY_NOT_AVAILABLE',
        `The turn of ${agentId} cannot be retried`,
      );
    await asAgent(
      withTxRetry(
        {
          db: this.db,
          logger: this.logger,
          operation: 'agents.retry',
          taskId: agentId,
        },
        async () => {
          const root = await agentTask(this.tasks, agentId, ownerId);
          if (await trainingMember(this.tasks, root))
            throw agentNotFound(agentId);
          // A message is what continues a conversation with a CLI.
          if (root.type === CLI_AGENT_TASK_TYPE) throw notAvailable();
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
    );
  }

  /**
   * Puts the user's command to compact the history in the queue of a conversation's root (context-compaction
   * KD-8, Flow 4): the `compact` message with `revive` wakes the root as a new message would and writes no history
   * entry; to a stopped root it carries the `resume` mark, as the user's message does. `COMPACT_NOT_AVAILABLE`
   * unless the message woke the root and the row its insert held was not `failed`: a working root, one waiting on a
   * card, or one a message woke first stays as it is, and the whole transaction rolls back with the message. Nor
   * when the root has no model answer since its last compaction or a sent `task` call still open.
   * In a training tree only its root takes it, as on `send`.
   */
  async compact({ agentId, ownerId }: AgentRef): Promise<void> {
    const notAvailable = (): AgentsError =>
      new AgentsError(
        'COMPACT_NOT_AVAILABLE',
        `The history of ${agentId} cannot be compacted now`,
      );
    await asAgent(
      withTxRetry(
        {
          db: this.db,
          logger: this.logger,
          operation: 'agents.compact',
          taskId: agentId,
        },
        async () => {
          const root = await agentTask(this.tasks, agentId, ownerId);
          if (await trainingMember(this.tasks, root))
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
    );
  }

  /**
   * Interrupts the agent: an agent waiting for the user's answer is stopped with its tree, which ends its open request
   * unanswered; any other active agent closes its open calls on its next step and waits for a message.
   */
  async interrupt({
    agentId,
    ownerId,
  }: AgentRef): Promise<'interrupted' | 'not_active'> {
    const task = await agentTask(this.tasks, agentId, ownerId);
    // An interrupted member of a training would wait for a message it never takes.
    if (await trainingMember(this.tasks, task)) throw agentNotFound(agentId);
    const action = interruptActionOf(
      task,
      await this.tasks.listTree(task.rootId, ownerId),
    );
    switch (action) {
      case 'nothing':
        return 'not_active';
      case 'stop': {
        const stoppedIds = await asAgent(this.tasks.stop(agentId, ownerId));
        return stoppedIds.length === 0 ? 'not_active' : 'interrupted';
      }
      case 'interrupt':
        return asAgent(
          this.tasks.interrupt(agentId, ownerId, {
            kind: interrupt,
            payload: {},
            revive: false,
          }),
        );
    }
  }

  /** Stops an agent with its tree, or a background script by the id of its task; `[]` — it had finished. */
  async stop({ agentId, ownerId }: AgentRef): Promise<string[]> {
    const task = await asAgent(this.tasks.get(agentId, ownerId));
    if (isQuestion(task)) throw agentNotFound(agentId);
    // Flow 7: `tasks.stop` and nothing else; `history` shows the stop records. The agent of a script reads who stopped it.
    return asAgent(
      this.tasks.stop(
        agentId,
        ownerId,
        isScript(task) ? STOPPED_BY_USER : undefined,
      ),
    );
  }

  async resolveConfirmation(
    request: ResolveConfirmationRequest,
  ): Promise<ConfirmationOutcome> {
    const { decisionId, ownerId, approve, args, allowInConversation, answers } =
      request;
    const startedAt = Date.now();
    const outcome = await this.resolution(request);
    this.logger.info('agents.resolveConfirmation answered', {
      decisionId,
      ownerId,
      approve,
      withArgs: args !== undefined,
      allowInConversation: allowInConversation === true,
      // Without the command, whose text stays out of the log.
      allowed:
        'allowed' in outcome && outcome.allowed !== undefined
          ? {
              rootId: outcome.allowed.rootId,
              server: outcome.allowed.pair.server,
              tool: outcome.allowed.pair.tool,
              changed: outcome.allowed.changed,
            }
          : undefined,
      answers:
        answers === undefined ? null : Object.keys(answers.values).length,
      withToken: request.token !== undefined,
      commentChars: request.comment?.length ?? null,
      outcome: outcome.outcome,
      violations:
        outcome.outcome === 'answers_invalid'
          ? outcome.violations.length
          : undefined,
      durationMs: Date.now() - startedAt,
    });
    return outcome;
  }

  private async resolution({
    decisionId,
    ownerId,
    approve,
    args,
    allowInConversation,
    answers,
    token,
    comment,
    forSession,
    installationId,
  }: ResolveConfirmationRequest): Promise<ConfirmationOutcome> {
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
    if (card !== undefined && answeredElsewhere(card.payload, installationId))
      return { outcome: 'other_desktop' };
    // A token on a card that is already closed is still saved (DC-2), so the card's status is not read here.
    const connect =
      card !== undefined
        ? await this.connectDecision(decisionId, ownerId, card, approve, token)
        : undefined;
    if (connect !== undefined) return connect;
    // The third answer allows a pair, so only the card of a changing MCP tool or action takes it (improvements
    // design-server.md, Contract Definitions «POST /api/decisions/:decisionId»); nothing is written otherwise.
    const pair =
      allowInConversation === true && card !== undefined
        ? cardPairOf(card)
        : undefined;
    if (pair === null) return { outcome: 'not_mcp_card' };
    const elicitation = card?.kind === AGENTS_ELICITATION_CONFIRMATION;
    // A server's request is answered with its form or «Не отправлять», never with a comment (chat-forms «Операции»).
    if (elicitation && comment !== undefined)
      return { outcome: 'comment_refused' };
    // The server gets the answers only on an accept, so a refusal keeps none and an accept always has them.
    const given = elicitation
      ? approve
        ? (answers ?? NO_ANSWERS)
        : undefined
      : answers;
    if (forSession === true && card !== undefined && !offersSession(card))
      return { outcome: 'session_refused' };
    const open = card !== undefined && question?.status === waiting;
    // Answers go only on a form card, and on an open one they pass the one check of its form (chat-forms KD-2).
    if (given !== undefined && open) {
      const checked = this.answersCheck(card, given);
      if (checked !== null) return checked;
    }
    const edited =
      args !== undefined && open ? { args: this.editedArgs(card, args) } : {};
    // The step reads `{ approve, args?, allowInConversation?, answers?, comment?, forSession? }` from the question's
    // result and the call id from its input.
    const answer = {
      approve,
      ...edited,
      ...(allowInConversation === true ? { allowInConversation: true } : {}),
      ...(given === undefined ? {} : { answers: given }),
      ...(comment === undefined ? {} : { comment }),
      ...(forSession === undefined ? {} : { forSession }),
    };
    if (question !== undefined && pair !== undefined)
      return this.answerAllowing(decisionId, ownerId, answer, {
        rootId: question.rootId,
        pair,
      });
    const outcome = await this.tasks.answer(decisionId, ownerId, answer);
    return {
      outcome: outcome === 'answered' ? 'resolved' : 'already_resolved',
    };
  }

  /**
   * The answer «allow in this conversation» in one transaction: only the answer that closes the card allows its pair to
   * the conversation, and only a changed permission is audited and sent as the conversation's `summary`.
   */
  private async answerAllowing(
    decisionId: string,
    ownerId: string,
    answer: unknown,
    allowed: AllowedPair,
  ): Promise<ConfirmationOutcome> {
    const { rootId, pair } = allowed;
    return withTxRetry(
      {
        db: this.db,
        logger: this.logger,
        operation: 'agents.resolveConfirmation',
        taskId: decisionId,
      },
      async (): Promise<ConfirmationOutcome> => {
        const outcome = await this.tasks.answer(decisionId, ownerId, answer);
        if (outcome !== 'answered')
          return {
            outcome: 'already_resolved',
            allowed: { ...allowed, changed: false },
          };
        const changed = await this.conversationRows.grantTool(rootId, pair);
        if (changed) {
          await this.audit(
            conversationGrantEntry('granted', { ownerId, rootId, pair }),
          );
          await signalConversation(this.signals, {
            ownerId,
            event: {
              type: 'change',
              data: { threadId: rootId, kind: 'summary' },
            },
          });
        }
        return { outcome: 'resolved', allowed: { ...allowed, changed } };
      },
    );
  }

  /** Why the answers do not fit the open card, `null` when they do: no other card than a form card takes answers. */
  private answersCheck(
    card: z.infer<typeof QuestionInputSchema>,
    answers: FormAnswers,
  ): ConfirmationOutcome | null {
    if (!FORM_CARDS.has(card.kind)) return { outcome: 'not_question_card' };
    const violations = formViolations(
      FormSchema.parse(card.payload.content),
      answers,
    );
    return violations.length === 0
      ? null
      : { outcome: 'answers_invalid', violations };
  }

  /**
   * A decision that brings a token or answers a connection card, open or closed (personal-token DC-2, DC-3): a
   * decision that does not fit the card is `connect_mismatch`; an approval with a token saves it to the user's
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
  ): Promise<ConfirmationOutcome | undefined> {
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
      return { outcome: 'connect_mismatch' };
    }
    if (!approve || content === undefined || token === undefined)
      return undefined;
    const closed = await this.accounts.saveToken({
      ownerId,
      server: content.server,
      token,
      source: 'card',
    });
    return {
      outcome: closed.includes(decisionId) ? 'resolved' : 'already_resolved',
    };
  }

  /**
   * The edited arguments parsed by the tool's schema; `INVALID_ARGUMENTS` unless the tool allows the edit. The card of
   * a CLI's start edits only the task and the files: the call keeps the rest.
   */
  private editedArgs(
    { kind, payload }: z.infer<typeof QuestionInputSchema>,
    edit: unknown,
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
    const parsed =
      kind === AGENTS_CLI_START_CONFIRMATION
        ? editedCliStart(payload.args, edit)
        : tool.argsSchema.safeParse(edit);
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
