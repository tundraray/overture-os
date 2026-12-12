import type { Logger } from '@overture-os/common';
import type {
  FileSummary,
  SettingsValue,
  ToolRefusalReason,
} from '@overture-os/contracts';

import type { McpAccounts } from '../mcp/mcp-accounts';
import type {
  McpCallResponse,
  McpClient,
  McpElicitationHandler,
} from '../mcp/mcp-client';
import type { McpElicitations } from '../mcp/mcp-elicitations';
import type { McpFailureReason } from '../mcp/mcp-failure';
import { sendAsOwner } from '../mcp/mcp-send';
import { type McpOutcome, scriptValueOf, toOutcome } from '../mcp/mcp-outcome';
import type { StoredToolResult } from '@overture-os/db';
import type { SkillRead } from '../session/history-entries';
import { MCP_ARGS_SCHEMA, type McpCall, type ResolvedCall } from './call-check';
import { cutText, maskValue, wrapperText } from './results/large-result';
import { callTarget, loggedArgs } from './tool-registry';
import { recordedMcpCall } from '../training/training-tree';

/** How a tool call the runner ran ended; a refusal reached no external system. */
export type ToolExecution =
  | {
      readonly kind: 'done';
      readonly outcome: McpOutcome;
      readonly text: string;
      /** Why an MCP call got no answer; only with `transport_failure` and `unknown`. */
      readonly failureReason?: McpFailureReason;
      /** Script output of a `run_code` run: text of a successful run, `null` of a failed one. */
      readonly output?: string | null;
      /** The tools whose calls a code run of a training tree recorded and did not send, in call order. */
      readonly recorded?: readonly string[];
      /** The value a script gets for its call from code with `success` or `empty` (code-execution KD-2). */
      readonly fullResult?: { readonly value: unknown };
      /**
       * The full result of a direct MCP call with `success` or `empty`, or of a trainer's read, secrets masked: the step's commit
       * stores it with the closing, whatever its length (code-execution KD-5, DC-8; tool-result-reading R-4).
       */
      readonly stored?: StoredToolResult;
      /** The child a `start_agent`-like call started. */
      readonly childAgentId?: string;
      /** The skill and the version a successful `read_skill` call read (plugins design-skills.md, KD-5). */
      readonly skill?: SkillRead;
      /** The file a `save_file` call saved (conversation-files DC-10). */
      readonly file?: FileSummary;
      /** The `ui://` widget the listing of a direct MCP call's tool named (chat-forms KD-5). */
      readonly resourceUri?: string;
    }
  | {
      readonly kind: 'refused';
      readonly reason: ToolRefusalReason;
      /** The refused model of a refusal by model; absent otherwise. */
      readonly refusalDetail?: { readonly model: string } | null;
      /** What the model reads after `[refused: <reason>]` (deep-agents KD-4); absent — the reason alone. */
      readonly text?: string;
    };

/**
 * The step's signal was aborted around an outside call: the step's result is rejected by the runtime,
 * so the step writes nothing (T4.1).
 */
export interface AbortedExecution {
  readonly kind: 'aborted';
}

/** A confirmed call that was not sent: the intent was fenced, or the call was no longer awaiting. */
export interface NotSent {
  readonly kind: 'not_sent';
  readonly reason: 'fenced' | 'not_awaiting';
}

/** What a log record of a call names: its id, tool, server and arguments. */
export interface LoggedCall {
  readonly callId: string;
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
}

export function loggedCall(call: ResolvedCall): LoggedCall {
  return {
    callId: call.callId,
    ...callTarget(call.tool),
    args: loggedArgs(call.tool, call.args),
  };
}

/** The log record of one tool call: its level, message and fields. */
export interface CallLog {
  readonly level: 'info' | 'warn';
  readonly message: string;
  readonly fields: Record<string, unknown>;
}

/** The record of one tool call the runner ran (rule 9 of the plan): ids, tool, server, arguments, outcome, reason, duration. */
export function callLog(
  call: LoggedCall,
  execution: ToolExecution | AbortedExecution | NotSent,
  startedAt: number,
): CallLog {
  const fields = { ...call, durationMs: Date.now() - startedAt };
  switch (execution.kind) {
    case 'done':
      return {
        level: 'info',
        message: 'tool call finished',
        fields: {
          ...fields,
          outcome: execution.outcome,
          reason: execution.failureReason ?? null,
          resultChars: execution.text.length,
        },
      };
    case 'refused':
      return {
        level: 'info',
        message: 'tool call finished',
        fields: { ...fields, outcome: 'refused', reason: execution.reason },
      };
    case 'aborted':
      return {
        level: 'info',
        message: 'tool call aborted by the step signal',
        fields: { ...fields, outcome: null, reason: 'aborted' },
      };
    case 'not_sent':
      return {
        level: 'warn',
        message: 'confirmed tool call not sent',
        fields: { ...fields, outcome: null, reason: execution.reason },
      };
  }
}

/** What sending an MCP call and shaping its answer needs. */
export interface McpCallOptions {
  /** Sends a call to its server with the credentials of the call (KD-3). */
  readonly client: Pick<McpClient, 'callTool'>;
  /** The credentials of the caller's owner, read just before the call (KD-5). */
  readonly accounts: Pick<McpAccounts, 'credentialsFor'>;
  /** `MCP_CALL_TIMEOUT_MS`: bounds one call, the handshake included. */
  readonly callTimeoutMs: number;
  /**
   * The settings of large results (tool-result-reading R-5), read on every direct MCP call that ends
   * `success` or `tool_error`: its threshold decides whether the model gets the whole text or the wrapper.
   */
  readonly resultSettings: () => Promise<SettingsValue<'tool_result_settings'>>;
  /** The logger's redaction by value: every MCP text the model gets and every stored result passes it. */
  readonly maskSecrets: (text: string) => string;
  /** Answers a server's request for data during a direct call of a user's turn (chat-forms KD-4). */
  readonly elicitations: Pick<McpElicitations, 'answer'>;
}

/** The step a direct MCP call runs in: its signal and logger, its limit and the caller's session description. */
export interface McpStep {
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /** When `RUNTIME_STEP_MS` cuts the step off, epoch ms. */
  readonly deadline: number;
  readonly description: string;
}

/** The two ways an MCP call goes out: a direct call of the model, and a script's call. */
export interface McpCalls {
  /** A direct call: its answer masked, a large one wrapped, the full result kept for the step's commit. */
  readonly direct: (
    call: McpCall,
    step: McpStep,
  ) => Promise<ToolExecution | AbortedExecution>;
  /** A script's call: the whole text and, with `success` or `empty`, the value. */
  readonly fromCode: (
    call: McpCall,
    signal: AbortSignal,
    logger: Logger,
  ) => Promise<ToolExecution | AbortedExecution>;
}

export function createMcpCalls(options: McpCallOptions): McpCalls {
  const {
    client,
    accounts,
    callTimeoutMs,
    resultSettings,
    maskSecrets,
    elicitations,
  } = options;

  /** Sends one MCP call with the owner's credentials (`sendAsOwner`). */
  function sendMcp(request: {
    readonly server: string;
    readonly tool: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly ownerId: string;
    readonly signal: AbortSignal;
    /** Builds the call's answer to a server's request from the server's address; absent — none is declared. */
    readonly elicitation?: (serverUrl: string) => McpElicitationHandler;
  }): Promise<McpCallResponse | { readonly kind: 'server_gone' }> {
    return sendAsOwner(accounts, request, ({ url, auth }) =>
      client.callTool({
        url,
        auth,
        timeoutMs: callTimeoutMs,
        signal: request.signal,
        request: { name: request.tool, arguments: request.args },
        ...(request.elicitation === undefined
          ? {}
          : { elicitation: request.elicitation(url) }),
      }),
    );
  }

  /**
   * Sends an MCP call and turns its answer into an execution with `finish`; the step's signal and a server
   * gone since the check end it before. The one place every MCP call goes out from: a training tree's call is
   * first offered to `recordedMcpCall`.
   */
  async function callMcp(
    call: McpCall,
    signal: AbortSignal,
    logger: Logger,
    finish: (
      response: McpCallResponse,
    ) => ToolExecution | Promise<ToolExecution>,
    step?: McpStep,
  ): Promise<ToolExecution | AbortedExecution> {
    if (signal.aborted) return { kind: 'aborted' };
    const args = MCP_ARGS_SCHEMA.parse(call.args);
    const recorded = recordedMcpCall(call, logger);
    if (recorded !== null) return recorded;
    const { server, tool } = call.tool.mcp;
    try {
      const response = await sendMcp({
        server,
        tool,
        args,
        ownerId: call.caller.ownerId,
        signal,
        ...(step !== undefined && call.caller.attendance.kind === 'user'
          ? {
              elicitation: (serverUrl: string) =>
                elicitationOf(call, { ...step, serverUrl, args }),
            }
          : {}),
      });
      if (signal.aborted) return { kind: 'aborted' };
      if (response.kind === 'server_gone')
        return { kind: 'refused', reason: 'tool_not_in_definition' };
      const execution = await finish(response);
      return signal.aborted ? { kind: 'aborted' } : execution;
    } catch (error) {
      if (signal.aborted) return { kind: 'aborted' };
      throw error;
    }
  }

  /**
   * A direct call's answer for the model (tool-result-reading R-1, R-3, R-4): the text masked; a `success`
   * longer than `storeFromChars` becomes the wrapper, a `tool_error` is cut there; `success` and `empty`
   * carry their full result for the step's commit.
   */
  async function directExecution(
    call: McpCall,
    response: McpCallResponse,
    logger: Logger,
  ): Promise<ToolExecution> {
    const { server, tool, readOnly, resourceUri } = call.tool.mcp;
    const result = toOutcome(response, { server, readOnly });
    const done = {
      kind: 'done',
      outcome: result.outcome,
      ...(result.reason === undefined ? {} : { failureReason: result.reason }),
      ...(resourceUri === undefined ? {} : { resourceUri }),
    } as const;
    if (response.kind !== 'result') return { ...done, text: result.text };
    const text = maskSecrets(result.text);
    const stored = (): StoredToolResult => ({
      value: maskValue(scriptValueOf(response.result), maskSecrets),
      text,
    });
    if (result.outcome === 'empty') return { ...done, text, stored: stored() };
    const settings = await resultSettings();
    if (result.outcome === 'tool_error')
      return { ...done, text: cutText(text, settings.storeFromChars) };
    if (text.length <= settings.storeFromChars)
      return { ...done, text, stored: stored() };
    logger.info('tool result wrapped', {
      callId: call.callId,
      server,
      tool,
      chars: text.length,
      previewChars: settings.previewChars,
    });
    return {
      ...done,
      text: wrapperText({
        callId: call.callId,
        text,
        previewChars: settings.previewChars,
      }),
      stored: stored(),
    };
  }

  /** A script's call's answer, as today: the whole text and, with `success` or `empty`, the value. */
  function codeExecution(
    call: McpCall,
    response: McpCallResponse,
  ): ToolExecution {
    const { server, readOnly } = call.tool.mcp;
    const result = toOutcome(response, { server, readOnly });
    const hasValue =
      response.kind === 'result' &&
      (result.outcome === 'success' || result.outcome === 'empty');
    return {
      kind: 'done',
      outcome: result.outcome,
      text: result.text,
      ...(result.reason === undefined ? {} : { failureReason: result.reason }),
      ...(hasValue
        ? { fullResult: { value: scriptValueOf(response.result) } }
        : {}),
    };
  }

  /**
   * The answer of a direct call to its server's requests (KD-4): the wait ends `MCP_CALL_TIMEOUT_MS` before the
   * step's limit, which leaves the server the time of a call to finish after the answer.
   */
  function elicitationOf(
    call: McpCall,
    scope: McpStep & {
      readonly serverUrl: string;
      readonly args: Readonly<Record<string, unknown>>;
    },
  ): McpElicitationHandler {
    const waitUntil = scope.deadline - callTimeoutMs;
    const { server, tool } = call.tool.mcp;
    return {
      maxWaitMs: Math.max(0, waitUntil - Date.now()),
      answer: (params, signal) =>
        elicitations.answer(
          {
            agentId: call.caller.agentId,
            ownerId: call.caller.ownerId,
            description: scope.description,
            callId: call.callId,
            server,
            serverUrl: scope.serverUrl,
            tool,
            args: scope.args,
            waitUntil,
            logger: scope.logger,
          },
          params,
          signal,
        ),
    };
  }

  return {
    direct: (call, step) =>
      callMcp(
        call,
        step.signal,
        step.logger,
        (response) => directExecution(call, response, step.logger),
        step,
      ),
    fromCode: (call, signal, logger) =>
      callMcp(call, signal, logger, (response) =>
        codeExecution(call, response),
      ),
  };
}
