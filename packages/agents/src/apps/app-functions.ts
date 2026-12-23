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
import { McpApps } from '../mcp/mcp-apps';
import { scriptValueOf } from '../mcp/mcp-outcome';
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

/** An MCP call that failed or was refused during a trial: the tool's answer, not the function's code. */
export interface TrialToolFailure {
  readonly tool: string;
  readonly reason: string | null;
}

/** A trial's answer and the MCP calls that failed in it, whether or not the function's code caught them. */
export interface AppFunctionTrialAnswer {
  readonly answer: AppFunctionRunAnswer;
  readonly toolFailures: readonly TrialToolFailure[];
}

/** A call's answer and, for an MCP call the rights refused, the refusal. */
interface CallAnswer {
  readonly answer: RequestAnswer;
  readonly refusal: AppToolRefusal | null;
}

function value(result: unknown): CallAnswer {
  return { answer: { kind: 'value', value: result }, refusal: null };
}

function scriptError(
  outcome: string,
  reason: string | null,
  text: string,
): CallAnswer {
  return {
    answer: { kind: 'error', error: { outcome, reason, text } },
    refusal: null,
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

function isArgsObject(args: unknown): args is Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args);
}

/**
 * The functions of an open app: a function of the active version runs in
 * the sandbox through its own executor, with no limit of runs at once and no count of its calls, stopped only by the
 * time and memory of the sandbox settings. It sees only `input` and `callTool`: `store_*` goes to the store of the
 * run's app, `mcp__…` to `McpApps` with the viewer's rights; any other name, a function's among them, is rejected to
 * the script. The caller has checked that the viewer sees the app. Every run writes one `app_function_call` audit
 * record; the store and `McpApps` write their own for each call from inside.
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

  run(run: AppFunctionRun): Promise<AppFunctionRunAnswer> {
    return this.execute(run, (request) =>
      this.answerRequest(run.scope, request),
    );
  }

  /**
   * A trial of a function before its version is saved: the same run, but the store is only read — a write is
   * rejected to the script and nothing is written. MCP calls go out as in `run`: an app reads only read tools. Every MCP
   * call that failed or was refused is named, so a tool's failure is told apart from an error of the code.
   */
  async trial(run: AppFunctionRun): Promise<AppFunctionTrialAnswer> {
    const toolFailures: TrialToolFailure[] = [];
    const answer = await this.execute(run, async (request) => {
      if (request.op !== 'call') return this.answerRequest(run.scope, request);
      const operation = AppStoreOperationSchema.safeParse(request.name);
      if (operation.success && operation.data !== 'store_list')
        return scriptError(
          'dry_run',
          null,
          `${request.name} is not run in a trial: a trial writes nothing`,
        );
      const call = await this.answerRequest(run.scope, request);
      const { answer: sent } = call;
      if (
        !operation.success &&
        sent.kind === 'error' &&
        (sent.error.outcome === 'failed' || sent.error.outcome === 'refused')
      )
        toolFailures.push({ tool: request.name, reason: sent.error.reason });
      return call;
    });
    return { answer, toolFailures };
  }

  private async execute(
    run: AppFunctionRun,
    answerRequest: (request: BridgeRequest) => Promise<CallAnswer>,
  ): Promise<AppFunctionRunAnswer> {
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
      onRequest: async (request) => {
        const call = await answerRequest(request);
        refusal ??= call.refusal;
        return call.answer;
      },
      signal: run.signal,
      logger,
    });
    const answer = appFunctionAnswer(outcome, refusal);
    await this.audit({
      kind: 'app_function_call',
      actor: scope.viewerId,
      objectType: 'app',
      objectId: `${scope.appId}/${fn.name}`,
      outcome: answer.kind === 'value' ? 'success' : 'failed',
      ...stopReasonOf(outcome, answer),
    });
    logger.info('app function finished', {
      outcome: answer.kind,
      reason: answer.kind === 'failed' ? answer.reason : null,
      executorReason: outcome.status === 'failed' ? outcome.reason : null,
      refusedTool: answer.kind === 'refused' ? answer.tool : null,
      durationMs: Date.now() - startedAt,
    });
    return answer.kind === 'failed'
      ? { ...answer, timeoutSeconds: APP_FUNCTION_TIMEOUT_MS / 1000 }
      : answer;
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

  /** A read tool of an MCP server with the viewer's rights; a refusal is rejected to the script and remembered. */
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
    switch (answer.kind) {
      case 'result':
        // The value a script gets, as in `run_code`: the structured content, else the text parsed as JSON. The
        // result is the server's own with its secrets masked, so its content blocks are those of a tool result.
        return value(scriptValueOf(answer.result as CallToolResult));
      case 'refused':
        return {
          ...scriptError(
            'refused',
            answer.reason,
            `${name} refused: ${answer.reason}`,
          ),
          refusal: { reason: answer.reason, tool: name },
        };
      case 'failed':
        return scriptError(
          'failed',
          answer.reason,
          `${name} failed: ${answer.reason}`,
        );
    }
  }
}

/** Why the run stopped, for the audit: the executor's reason; a returned result that is not JSON broke the protocol. */
function stopReasonOf(
  outcome: RunOutcome,
  answer: AppFunctionAnswer,
): { reason?: FailReason } {
  if (outcome.status === 'failed') return { reason: outcome.reason };
  return answer.kind === 'value' ? {} : { reason: 'protocol' };
}
