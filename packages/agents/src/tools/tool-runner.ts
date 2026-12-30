import { errorText, type Logger, maskSecrets } from '@overture-os/common';
import {
  AGENTS_TOOL_CONFIRMATION,
  type FormAnswers,
} from '@overture-os/contracts';
import { type CallKey, SettingsRepository } from '@overture-os/db';
import type { StepContext, StepEffects } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import {
  type AccessAudit,
  type AccessGate,
  OwnerDisabledError,
} from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  MASK_SECRETS,
} from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { McpAccounts } from '../mcp/mcp-accounts';
import { McpClient } from '../mcp/mcp-client';
import { McpElicitations } from '../mcp/mcp-elicitations';
import { McpSignIn } from '../mcp/mcp-sign-in';
import { CallRecords } from '../session/call-records';
import type { ToolGrant } from '../session/history-entries';
import { type InCommitCall, isInCommit, type ResolvedCall } from './call-check';
import {
  type CodeCallExecution,
  type CodeCallRequest,
  type CodeCallScope,
  createCodeCall,
} from './code-call';
import type {
  BackgroundExecution,
  InCommitToolInput,
  OutsideToolInput,
  ToolReview,
} from './tool';
import {
  type AbortedExecution,
  createMcpCalls,
  callLog,
  loggedCall,
  type McpCalls,
  type NotSent,
  type ToolExecution,
} from './tool-execution';
import { readToolResultSettings } from './results/large-result';
import {
  callTarget,
  isAction,
  isMcp,
  type SessionTool,
  ToolRegistry,
} from './tool-registry';
import { UNREAD_MESSAGE_REFUSAL, UnreadMessages } from './unread-messages';

/** What `planInCommit` gives the step: run inside `commit(effects)`. */
export type InCommitPlan = (effects: StepEffects) => Promise<ToolExecution>;

/** What an in-commit tool's `prepare` gave, outside the transaction. */
interface Prepared {
  readonly kind: 'prepared';
  readonly value: unknown;
}

export type ConfirmedSend =
  | {
      readonly kind: 'sent';
      readonly execution:
        ToolExecution | BackgroundExecution | AbortedExecution;
    }
  | NotSent
  /** An in-commit tool: the intent and the call happen in the step's commit transaction. */
  | {
      readonly kind: 'in_commit';
      readonly commit: (
        effects: StepEffects,
      ) => Promise<ToolExecution | NotSent>;
    };

/** The decision request of a tool with confirmation (design-agents.md). */
export interface ConfirmationRequest {
  readonly kind: string;
  readonly payload: {
    readonly agentId: string;
    readonly description: string;
    readonly callId: string;
    readonly tool: string;
    readonly server: string | null;
    readonly args: unknown;
    readonly content: unknown;
  };
}

/** The card of a call that needs a decision, or what its tool's `review` said before any card (deep-agents KD-3). */
export type ConfirmationCard =
  | { readonly kind: 'request'; readonly request: ConfirmationRequest }
  | Exclude<ToolReview, { readonly kind: 'card' }>;

/**
 * The step context the runner needs for an outside call; the tool gets the signal, logger and guard in its input. An
 * MCP call waits for the user no later than `deadline`, and its card carries the caller's session `description`.
 * `authRequiredServers` — the servers an earlier direct call of the step ended `auth_required` on:
 * the user is not asked to sign in to them again in this step. `signInHolds` — a direct call the server refused for want
 * of a sign-in waits for it inside the call; otherwise it ends, and the agent asks the user to connect the server.
 */
export type OutsideContext = Pick<
  StepContext,
  'signal' | 'logger' | 'guard' | 'deadline' | 'yieldSlot'
> &
  Pick<OutsideToolInput<unknown>, 'toEnd' | 'installationId' | 'placeId'> & {
    readonly description: string;
    readonly authRequiredServers: ReadonlySet<string>;
    readonly signInHolds: boolean;
  };

/** The user's decision a confirmed call is sent with (`sendConfirmed`). */
export interface ConfirmedDecision {
  readonly editedArgs?: unknown;
  readonly confirmed?: unknown;
  readonly answers?: FormAnswers;
  readonly grant?: ToolGrant;
}

/** The step context of a confirmed call: the intent goes through `guard`. */
export type ConfirmContext = OutsideContext & Pick<StepContext, 'taskId'>;

/** The tool runner of the step (C3 `ToolRunner`; KD-4, KD-5, Flow 5). */
@Injectable()
export class ToolRunner {
  private readonly mcpCalls: McpCalls;
  private readonly codeCall: (
    request: CodeCallRequest,
    scope: CodeCallScope,
  ) => Promise<CodeCallExecution>;
  /** The logger's redaction by value: the text of a tool error the model gets passes it too. */

  constructor(
    /** Writes the `tool_sent` intent of a confirmed call before it goes out. */
    @Inject(CallRecords) private readonly callRecords: CallRecords,
    /** Sends a call to its server with the credentials of the call (KD-3). */
    @Inject(McpClient) client: Pick<McpClient, 'callTool'>,
    /** The credentials of the caller's owner, read just before the call (KD-5). */
    @Inject(McpAccounts) accounts: Pick<McpAccounts, 'credentialsFor'>,
    /**
     * Asked before every call a script makes (design-access.md KD-1, KD-4): a disabled owner rejects it with
     * `OwnerDisabledError`; an MCP pair it does not allow is refused `no_access` before any credentials are read.
     * A call of the agent's own list is not asked again: the list was built by the owner's rights at the turn's start.
     */
    @Inject(ACCESS_GATE) access: Pick<AccessGate, 'tools'>,
    /** Gets the `access_denied` and `tool_call_refused` records of the calls from code it refuses (KD-6). */
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    /** `mcpCallTimeoutMs` bounds one MCP call, the handshake included. */
    @Inject(AGENTS_CONFIG) config: Pick<AgentsConfig, 'mcpCallTimeoutMs'>,
    /** The settings of large results (tool-result-reading R-5), the key read on every direct MCP call. */
    @Inject(SettingsRepository)
    settingsRows: Pick<SettingsRepository, 'read'>,
    /** The logger's redaction by value: every MCP text the model gets and every stored result passes it. */
    @Inject(MASK_SECRETS) mask: (text: string) => string,
    /** Answers a server's request for data during a direct MCP call of a user's turn (chat-forms KD-4). */
    @Inject(McpElicitations) elicitations: Pick<McpElicitations, 'answer'>,
    /** Asks the user to sign in to a server that refused a direct MCP call of his turn for want of an account. */
    @Inject(McpSignIn) signIn: Pick<McpSignIn, 'request'>,
    /** The tools of the caller's servers, read for every call a script makes. */
    @Inject(ToolRegistry) registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    /** Asked before a changing MCP call or plugin action leaves. */
    @Inject(UnreadMessages)
    private readonly unread: Pick<UnreadMessages, 'holdChangeOf'>,
  ) {
    this.mcpCalls = createMcpCalls({
      client,
      accounts,
      callTimeoutMs: config.mcpCallTimeoutMs,
      resultSettings: () => readToolResultSettings(settingsRows),
      maskSecrets: mask,
      elicitations,
      signIn,
      unread,
    });
    this.codeCall = createCodeCall({
      access,
      audit,
      callMcp: this.mcpCalls.fromCode,
      registry,
    });
  }

  /**
   * A changing MCP tool (not `readOnlyHint`), or a tool with `confirmation` whose `required(args)` is
   * true or not set (KD-4; code-execution KD-4).
   */
  needsConfirmation(call: ResolvedCall): boolean {
    if (isMcp(call.tool)) return !call.tool.mcp.readOnly;
    const { confirmation } = call.tool.tool;
    if (confirmation === undefined) return false;
    return (
      confirmation.required === undefined || confirmation.required(call.args)
    );
  }

  /**
   * The question (`effects.ask`) of the call; `agents.tool_confirmation` for an MCP tool. A tool with
   * `review` is asked first, outside any transaction: its refusal is the answer and no request is made; its card is the request's content (deep-agents KD-3). Without `review` the content is the tool's
   * `content(args, tools)` — `tools` the step's tools (code-execution KD-10).
   */
  async confirmationRequest(
    call: ResolvedCall,
    { description }: ConfirmContext,
    tools: readonly SessionTool[],
  ): Promise<ConfirmationCard> {
    const confirmation = isMcp(call.tool)
      ? undefined
      : call.tool.tool.confirmation;
    const review: ToolReview =
      confirmation?.review === undefined
        ? {
            kind: 'card',
            content:
              confirmation === undefined
                ? {}
                : confirmation.content(call.args, tools),
          }
        : await confirmation.review(call.args, call.caller);
    if (review.kind !== 'card') return review;
    return {
      kind: 'request',
      request: {
        kind: confirmation?.kind ?? AGENTS_TOOL_CONFIRMATION,
        payload: {
          agentId: call.caller.agentId,
          description,
          callId: call.callId,
          ...callTarget(call.tool),
          args: call.args,
          content: review.content,
        },
      },
    };
  }

  /** Runs an MCP tool or an `outside` tool, outside any transaction, under the step's signal. */
  async runOutside(
    call: ResolvedCall,
    ctx: OutsideContext,
  ): Promise<ToolExecution | BackgroundExecution | AbortedExecution> {
    const startedAt = Date.now();
    const execution = await this.execute(call, ctx);
    const { level, message, fields } = callLog(
      loggedCall(call),
      execution,
      startedAt,
    );
    ctx.logger[level](message, fields);
    return execution;
  }

  /**
   * Checks and runs a script's call (code-execution, call-from-code check; KD-2, KD-8, DC-5, DC-6):
   * a name that is not an MCP tool's — `not_callable_from_code`; a `write` run and a name outside the confirmed
   * list — `not_in_confirmed_script`; the gate's answer asked for this call: a disabled owner rejects, a switched-off
   * tool is `tool_disabled` and a pair it does not allow `no_access`, each with one audit record; then `checkCall`
   * against the caller's tools as they are at this call; a `read` run and a tool without `McpTool.readOnly` —
   * `changing_in_read_run`.
   * An allowed call goes to its server on behalf of the caller's owner; a value is not cut, a server's error
   * text is not returned.
   */
  callFromCode(
    request: CodeCallRequest,
    scope: CodeCallScope,
  ): Promise<CodeCallExecution> {
    return this.codeCall(request, scope);
  }

  /**
   * The closure an `in_commit` tool runs in `commit(effects)`. The tool's `prepare` runs first, outside the
   * transaction; a `prepare` that throws ends the call as a tool error (KD-6). The step runs the closure in a
   * savepoint.
   */
  async planInCommit(
    call: InCommitCall,
    { logger, installationId }: ConfirmContext,
  ): Promise<InCommitPlan> {
    const prepared = await this.prepareInCommit(call, {
      logger,
      installationId,
    });
    return async (effects) => {
      const startedAt = Date.now();
      const execution =
        prepared.kind === 'prepared'
          ? await this.runInCommit(call, prepared.value, effects, {
              installationId,
            })
          : prepared;
      const { level, message, fields } = callLog(
        loggedCall(call),
        execution,
        startedAt,
      );
      logger[level](message, fields);
      return execution;
    };
  }

  /**
   * The execution of a call whose tool threw unexpectedly (data-model/design-runtime.md KD-6): `tool_error`
   * with the error's safe text (a failed query gives only the database's message), masked and cut, for the model to decide what to do next; the error is logged whole with the
   * call's id.
   */
  toolError(call: ResolvedCall, error: unknown, logger: Logger): ToolExecution {
    logger.error('tool threw; the call ends as a tool error', {
      ...loggedCall(call),
      error,
    });
    return {
      kind: 'done',
      outcome: 'tool_error',
      text: failureTextOf(`The tool failed: ${errorText(error)}`),
    };
  }

  /**
   * Sends a confirmed call once (Flow 5): first the `tool_sent` intent through `ctx.guard`; `fenced`, or a
   * call no longer awaiting confirmation, is not sent (Invariant 2). A changing MCP call or plugin action that unread messages hold is
   * refused in the same transaction, without an intent. `editedArgs` are the arguments the
   * user edited; they replace the call's. `confirmed` — `content` of the resolved request, given to
   * the tool in its input, `outside` or `in_commit` (code-execution KD-10; deep-agents KD-3). `answers` — the
   * user's answers of the decision, given to an `outside` tool (agent-guidance KD-1). `grant` — the
   * conversation's, for the third answer «allow in this conversation»: the decision carries it.
   */
  sendConfirmed(
    call: ResolvedCall,
    ctx: ConfirmContext,
    decision: ConfirmedDecision = {},
  ): Promise<ConfirmedSend> {
    return this.sendOnce(
      call,
      ctx,
      (key) => this.callRecords.markSent(key, decision.grant),
      decision.editedArgs,
      decision.confirmed,
      decision.answers ?? null,
    );
  }

  /**
   * Sends a call that needs a decision without asking anyone, as `sendConfirmed` with `confirmed` the card's
   * content: a training tree's, whose intent is written alone (self-learning design-training.md KD-3, place 1),
   * or one a permission allows (`grant`), whose intent comes with the decision «confirmed» carrying it
   * (improvements design-server.md KD-3, KD-4).
   */
  sendUnasked(
    call: ResolvedCall,
    ctx: ConfirmContext,
    confirmed: unknown,
    grant?: ToolGrant,
  ): Promise<ConfirmedSend> {
    return this.sendOnce(
      call,
      ctx,
      (key) => this.callRecords.markIntent(key, grant),
      undefined,
      confirmed,
    );
  }

  private async sendOnce(
    call: ResolvedCall,
    ctx: ConfirmContext,
    mark: (key: CallKey & { readonly args?: unknown }) => Promise<boolean>,
    editedArgs?: unknown,
    confirmed?: unknown,
    answers?: FormAnswers | null,
  ): Promise<ConfirmedSend> {
    const sent: ResolvedCall =
      editedArgs === undefined ? call : { ...call, args: editedArgs };
    const key = {
      taskId: ctx.taskId,
      callId: call.callId,
      ...(editedArgs === undefined ? {} : { args: editedArgs }),
    };
    if (isInCommit(call)) {
      const inCommit = { ...call, args: sent.args };
      const prepared = await this.prepareInCommit(inCommit, ctx);
      const run = async (effects: StepEffects): Promise<ToolExecution> =>
        prepared.kind === 'prepared'
          ? this.runInCommit(inCommit, prepared.value, effects, {
              confirmed,
              installationId: ctx.installationId,
            })
          : prepared;
      return {
        kind: 'in_commit',
        commit: async (effects) => {
          const startedAt = Date.now();
          const execution: ToolExecution | NotSent = (await mark(key))
            ? await run(effects)
            : { kind: 'not_sent', reason: 'not_awaiting' };
          const { level, message, fields } = callLog(
            loggedCall(sent),
            execution,
            startedAt,
          );
          ctx.logger[level](message, fields);
          return execution;
        },
      };
    }
    const startedAt = Date.now();
    // Committed before the request leaves: a step lost from here on finds the intent and never resends.
    const intent = await ctx.guard(async () => {
      if (
        (isMcp(sent.tool) || isAction(sent.tool)) &&
        (await this.unread.holdChangeOf(sent.caller))
      )
        return 'unread';
      return (await mark(key)) ? 'sent' : 'not_awaiting';
    });
    if (intent.outcome === 'fenced' || intent.value === 'not_awaiting') {
      const notSent: NotSent = {
        kind: 'not_sent',
        reason: intent.outcome === 'fenced' ? 'fenced' : 'not_awaiting',
      };
      const { level, message, fields } = callLog(
        loggedCall(sent),
        notSent,
        startedAt,
      );
      ctx.logger[level](message, fields);
      return notSent;
    }
    const execution =
      intent.value === 'unread'
        ? UNREAD_MESSAGE_REFUSAL
        : await this.execute(sent, ctx, confirmed, answers);
    const { level, message, fields } = callLog(
      loggedCall(sent),
      execution,
      startedAt,
    );
    ctx.logger[level](message, fields);
    return { kind: 'sent', execution };
  }

  private async execute(
    call: ResolvedCall,
    ctx: OutsideContext,
    confirmed?: unknown,
    answers?: FormAnswers | null,
  ): Promise<ToolExecution | BackgroundExecution | AbortedExecution> {
    const { tool } = call;
    if (isMcp(tool)) {
      return this.caught(call, ctx.logger, () =>
        this.mcpCalls.direct({ ...call, tool }, ctx),
      );
    }
    if (tool.tool.mode !== 'outside') {
      throw new Error(
        `Tool ${tool.name} runs in the commit transaction, not outside it`,
      );
    }
    if (ctx.signal.aborted) return { kind: 'aborted' };
    const outside = tool.tool;
    const result = await this.caught(call, ctx.logger, () =>
      outside.execute({
        args: call.args,
        caller: call.caller,
        callId: call.callId,
        signal: ctx.signal,
        logger: ctx.logger,
        guard: (work) => ctx.guard(work),
        toEnd: ctx.toEnd,
        deadline: ctx.deadline,
        yieldSlot: () => ctx.yieldSlot(),
        ...(ctx.installationId === undefined
          ? {}
          : { installationId: ctx.installationId }),
        ...(ctx.placeId === undefined ? {} : { placeId: ctx.placeId }),
        ...(confirmed === undefined ? {} : { confirmed }),
        ...(answers === undefined ? {} : { answers }),
      }),
    );
    return ctx.signal.aborted ? { kind: 'aborted' } : result;
  }

  /**
   * Runs the tool's own code outside any transaction (KD-6): an exception ends the call as a tool error and
   * the step goes on; a disabled owner still ends the step. A cut by the step's signal is the caller's.
   */
  private async caught<T>(
    call: ResolvedCall,
    logger: Logger,
    work: () => Promise<T>,
  ): Promise<T | ToolExecution> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof OwnerDisabledError) throw error;
      return this.toolError(call, error, logger);
    }
  }

  /** The tool's `prepare`, run before the commit transaction opens; one that throws is a tool error. */
  private prepareInCommit(
    call: InCommitCall,
    {
      logger,
      installationId,
    }: Pick<ConfirmContext, 'logger' | 'installationId'>,
  ): Promise<Prepared | ToolExecution> {
    return this.caught(call, logger, async (): Promise<Prepared> => {
      const value = await call.tool.tool.prepare?.({
        callId: call.callId,
        args: call.args,
        caller: call.caller,
        ...(installationId === undefined ? {} : { installationId }),
      });
      return { kind: 'prepared', value };
    });
  }

  private runInCommit(
    call: InCommitCall,
    prepared: unknown,
    effects: StepEffects,
    {
      confirmed,
      installationId,
    }: Pick<InCommitToolInput<unknown>, 'confirmed' | 'installationId'>,
  ): Promise<ToolExecution> {
    return call.tool.tool.execute({
      callId: call.callId,
      args: call.args,
      caller: call.caller,
      effects,
      prepared,
      ...(installationId === undefined ? {} : { installationId }),
      ...(confirmed === undefined ? {} : { confirmed }),
    });
  }
}

/** The longest failure text the model reads (data-model/design-runtime.md, KD-6); the log keeps it whole. */
const FAILURE_TEXT_MAX_CHARS = 1_000;

/**
 * A failure's text as the model reads it — a subagent's failure, a tool that threw: masked, then cut to
 * {@link FAILURE_TEXT_MAX_CHARS} (masking first, so a cut never leaves part of a secret unmasked).
 */
export function failureTextOf(message: string): string {
  return maskSecrets(message).slice(0, FAILURE_TEXT_MAX_CHARS);
}
