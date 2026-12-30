import type {
  BridgeRequest,
  CodeRunner,
  FailReason,
  RequestAnswer,
  RunOutcome,
} from '@overture-os/code-runner';
import type { Logger } from '@overture-os/common';
import {
  type AppFunction,
  type AppStoreOperation,
  AppStoreOperationSchema,
  type McpAppFailureReason,
  type McpAppRefusalReason,
  type McpAppToolResult,
  StoreCreateArgsSchema,
  StoreDeleteArgsSchema,
  StoreListArgsSchema,
  StoreUpdateArgsSchema,
} from '@overture-os/contracts';
import type { CallToolResult } from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { AccessAudit } from '../access-gate';
import {
  ACCESS_AUDIT,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  APP_CODE_RUNNER,
} from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { McpApps, type McpAppToolAnswer } from '../mcp/mcp-apps';
import { answerText, scriptValueOf } from '../mcp/mcp-outcome';
import { mcpToolNameParts } from '../mcp/mcp-tool';
import {
  APP_FUNCTION_TIMEOUT_MS,
  type AppFunctionAnswer,
  type AppToolRefusal,
  appFunctionAnswer,
  appRunLimits,
} from './app-function-rules';
import { type AppStoreAnswer, AppStore, type AppStoreScope } from './app-store';

/** One run of an app's function: whose call on which app, the function of its active version and its `input`. */
export interface AppFunctionRun {
  readonly scope: AppStoreScope;
  readonly fn: AppFunction;
  readonly input: Record<string, unknown>;
  /** Aborts when the client is gone. */
  readonly signal: AbortSignal;
}

/** The answer of a run with the run's time limit, which a failed answer names. */
export type AppFunctionRunAnswer =
  | Exclude<AppFunctionAnswer, { kind: 'failed' }>
  | (Extract<AppFunctionAnswer, { kind: 'failed' }> & {
      readonly timeoutSeconds: number;
    });

/** An MCP call of an app that gave no data: why, and the server's own text when it answered `tool_error`. */
export interface AppToolFailure {
  readonly tool: string;
  readonly reason: 'tool_error' | McpAppRefusalReason | McpAppFailureReason;
  readonly text: string | null;
}

/** The answer to a call of `tool` read as its data or as the failure that left it without data. */
export function appToolData(
  tool: string,
  answer: McpAppToolAnswer,
):
  | { readonly failure: null; readonly result: McpAppToolResult }
  | { readonly failure: AppToolFailure } {
  if (answer.kind !== 'result')
    return { failure: { tool, reason: answer.reason, text: null } };
  const { result } = answer;
  if (result.isError !== true) return { failure: null, result };
  const text = answerText(result as CallToolResult);
  return { failure: { tool, reason: 'tool_error', text } };
}

/** A trial's answer and what stood in the function's way, whether or not its code caught it. */
export interface AppFunctionTrialAnswer {
  readonly answer: AppFunctionRunAnswer;
  readonly toolFailures: readonly AppToolFailure[];
  /** The MCP call still without an answer when the run ended. */
  readonly unansweredTool: string | null;
  readonly writeRejected: boolean;
}

/** A call's answer and, for an MCP call that gave no data, the failure. */
interface CallAnswer {
  readonly answer: RequestAnswer;
  readonly failure: AppToolFailure | null;
}

/** Answers a request of the script. */
type AnswerRequest = (
  request: BridgeRequest,
  signal: AbortSignal,
) => Promise<CallAnswer>;

function value(result: unknown): CallAnswer {
  return { answer: { kind: 'value', value: result }, failure: null };
}

function scriptError(
  outcome: string,
  reason: string | null,
  text: string,
): CallAnswer {
  return {
    answer: { kind: 'error', error: { outcome, reason, text } },
    failure: null,
  };
}

function recordAnswer<T>(answer: AppStoreAnswer<T>): CallAnswer {
  return answer.kind === 'result'
    ? value(answer.result)
    : scriptError(
        'not_found',
        'record_not_found',
        'no record with this id in the collection',
      );
}

/** Runs `use` with the arguments read by `schema`; arguments outside it are rejected to the script. */
async function withArgs<T>(
  schema: z.ZodType<T>,
  args: unknown,
  use: (args: T) => Promise<CallAnswer>,
): Promise<CallAnswer> {
  const parsed = schema.safeParse(args);
  return parsed.success
    ? use(parsed.data)
    : scriptError('invalid_arguments', null, z.prettifyError(parsed.error));
}

/** The called name is an operation that changes the app's store. */
function isStoreWrite(name: string): boolean {
  const operation = AppStoreOperationSchema.safeParse(name);
  return operation.success && operation.data !== 'store_list';
}

function isArgsObject(args: unknown): args is Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args);
}

/**
 * The functions of an open app: a function of the active version runs in
 * the sandbox through its own executor, with no limit of runs at once and no count of its calls, stopped only by the
 * time and memory of the sandbox settings. It sees only `input` and `callTool`: `store_*` goes to the store of the
 * run's app, `mcp__…` to `McpApps` with the viewer's rights; any other name, a function's among them, is rejected to
 * the script. The caller has checked that the viewer sees the app. A run of an open app and a trial write one
 * `app_function_call` audit record; a plugin's action is audited by its call. The store and `McpApps` write their own
 * for each call from inside.
 */
@Injectable()
export class AppFunctions {
  private readonly logger: Logger;

  constructor(
    @Inject(APP_CODE_RUNNER) private readonly runner: CodeRunner,
    @Inject(AGENTS_CONFIG) private readonly config: AgentsConfig,
    @Inject(AppStore) private readonly store: AppStore,
    @Inject(McpApps) private readonly mcpApps: McpApps,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.app-functions' });
  }

  /** A function of an open app. */
  run(run: AppFunctionRun): Promise<AppFunctionRunAnswer> {
    return this.audited(run, (request) =>
      this.answerRequest(run.scope, request),
    );
  }

  /** The function of a plugin's changing action. */
  async change(run: AppFunctionRun): Promise<AppFunctionRunAnswer> {
    const { answer } = await this.execute(run, (request) =>
      this.answerRequest(run.scope, request),
    );
    return answer;
  }

  /** The function of a plugin's reading action: a write to the store is rejected to the script. */
  async read(run: AppFunctionRun): Promise<AppFunctionRunAnswer> {
    const { answer } = await this.execute(run, async (request) =>
      request.op === 'call' && isStoreWrite(request.name)
        ? scriptError(
            'not_allowed',
            null,
            `${request.name} is not run: this function only reads`,
          )
        : this.answerRequest(run.scope, request),
    );
    return answer;
  }

  /**
   * A trial of a function before its version is saved: the same run, but the store is only read — a write is
   * rejected to the script and nothing is written. MCP calls go out as in `run`: an app reads only read tools. The
   * answer names every MCP call that gave no data, the one the run did not wait for, and a rejected write, so the
   * cause of a failure is known beyond the script's own error.
   */
  async trial(run: AppFunctionRun): Promise<AppFunctionTrialAnswer> {
    const toolFailures: AppToolFailure[] = [];
    let unansweredTool: string | null = null;
    let writeRejected = false;
    const answer = await this.audited(run, async (request, signal) => {
      if (request.op !== 'call') return this.answerRequest(run.scope, request);
      if (isStoreWrite(request.name)) {
        writeRejected = true;
        return scriptError(
          'dry_run',
          null,
          `${request.name} is not run in a trial: a trial writes nothing`,
        );
      }
      if (!AppStoreOperationSchema.safeParse(request.name).success)
        signal.addEventListener('abort', () => {
          unansweredTool = request.name;
        });
      const call = await this.answerRequest(run.scope, request);
      if (call.failure !== null) toolFailures.push(call.failure);
      return call;
    });
    return { answer, toolFailures, unansweredTool, writeRejected };
  }

  /** Runs the function and writes its `app_function_call` record. */
  private async audited(
    run: AppFunctionRun,
    answerRequest: AnswerRequest,
  ): Promise<AppFunctionRunAnswer> {
    const { answer, stopReason } = await this.execute(run, answerRequest);
    await this.audit({
      kind: 'app_function_call',
      actor: run.scope.viewerId,
      objectType: 'app',
      objectId: `${run.scope.appId}/${run.fn.name}`,
      outcome: answer.kind === 'value' ? 'success' : 'failed',
      ...(stopReason === undefined ? {} : { reason: stopReason }),
    });
    return answer;
  }

  private async execute(
    run: AppFunctionRun,
    answerRequest: AnswerRequest,
  ): Promise<{
    readonly answer: AppFunctionRunAnswer;
    readonly stopReason: FailReason | undefined;
  }> {
    const { scope, fn } = run;
    const logger = this.logger.child({ ...scope, function: fn.name });
    const startedAt = Date.now();
    let refusal: AppToolRefusal | null = null;
    logger.info('app function started', {
      inputFields: Object.keys(run.input),
    });
    const outcome = await this.runner.run({
      script: fn.code,
      input: run.input,
      limits: appRunLimits(this.config.codeRun),
      onRequest: async (request, signal) => {
        const { answer, failure } = await answerRequest(request, signal);
        if (
          failure?.reason === 'no_access' ||
          failure?.reason === 'not_read_only'
        )
          refusal ??= { tool: failure.tool, reason: failure.reason };
        return answer;
      },
      signal: run.signal,
      logger,
    });
    const answer = appFunctionAnswer(outcome, refusal);
    logger.info('app function finished', {
      outcome: answer.kind,
      reason: answer.kind === 'failed' ? answer.reason : null,
      executorReason: outcome.status === 'failed' ? outcome.reason : null,
      refusedTool: answer.kind === 'refused' ? answer.tool : null,
      durationMs: Date.now() - startedAt,
    });
    return {
      answer:
        answer.kind === 'failed'
          ? { ...answer, timeoutSeconds: APP_FUNCTION_TIMEOUT_MS / 1000 }
          : answer,
      stopReason: stopReasonOf(outcome, answer),
    };
  }

  /** A request of the script: a `callTool` by name; a function has no results to read and no search. */
  private answerRequest(
    scope: AppStoreScope,
    request: BridgeRequest,
  ): Promise<CallAnswer> {
    if (request.op === 'read')
      return Promise.resolve(
        scriptError('not_found', null, 'a function has no results to read'),
      );
    if (request.op === 'search')
      return Promise.resolve(
        scriptError('not_found', null, 'a function has no search of tools'),
      );
    const operation = AppStoreOperationSchema.safeParse(request.name);
    if (operation.success)
      return this.storeCall(scope, operation.data, request.args);
    return this.mcpCall(scope, request.name, request.args);
  }

  private storeCall(
    scope: AppStoreScope,
    operation: AppStoreOperation,
    args: unknown,
  ): Promise<CallAnswer> {
    switch (operation) {
      case 'store_list':
        return withArgs(StoreListArgsSchema, args, async (parsed) =>
          value(await this.store.list(scope, parsed)),
        );
      case 'store_create':
        return withArgs(StoreCreateArgsSchema, args, async (parsed) =>
          value(await this.store.create(scope, parsed)),
        );
      case 'store_update':
        return withArgs(StoreUpdateArgsSchema, args, async (parsed) =>
          recordAnswer(await this.store.update(scope, parsed)),
        );
      case 'store_delete':
        return withArgs(StoreDeleteArgsSchema, args, async (parsed) =>
          recordAnswer(await this.store.delete(scope, parsed)),
        );
    }
  }

  /** A read tool of an MCP server with the viewer's rights; a call without data is remembered as a failure. */
  private async mcpCall(
    scope: AppStoreScope,
    name: string,
    args: unknown,
  ): Promise<CallAnswer> {
    const parts = mcpToolNameParts(name);
    if (parts === null)
      return scriptError(
        'unknown_tool',
        null,
        `${name} is neither a store operation nor an MCP tool`,
      );
    if (!isArgsObject(args))
      return scriptError(
        'invalid_arguments',
        null,
        'the arguments of an MCP tool are an object',
      );
    const answer = await this.mcpApps.callTool(
      {
        ownerId: scope.viewerId,
        server: parts.server,
        source: { kind: 'app', appId: scope.appId },
      },
      { tool: parts.tool, args },
    );
    // The value a script gets, as in `run_code`: the structured content, else the text parsed as JSON. The result is
    // the server's own with its secrets masked, so its content blocks are those of a tool result.
    const sent =
      answer.kind === 'result'
        ? value(scriptValueOf(answer.result as CallToolResult))
        : scriptError(
            answer.kind,
            answer.reason,
            `${name} ${answer.kind}: ${answer.reason}`,
          );
    return { ...sent, failure: appToolData(name, answer).failure };
  }
}

/** Why the run stopped, for the audit: the executor's reason; a returned result that is not JSON broke the protocol. */
function stopReasonOf(
  outcome: RunOutcome,
  answer: AppFunctionAnswer,
): FailReason | undefined {
  if (outcome.status === 'failed') return outcome.reason;
  return answer.kind === 'value' ? undefined : 'protocol';
}
