import type { CallToolResult } from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import type {
  AppRef,
  FileSummary,
  RefusalDetail,
  ToolInterruption,
  ToolRefusalReason,
} from '@overture-os/contracts';
import { SettingsRepository, type StoredToolResult } from '@overture-os/db';

import { AGENTS_CONFIG, MASK_SECRETS } from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { McpAccounts } from '../mcp/mcp-accounts';
import { McpClient, type McpElicitationHandler } from '../mcp/mcp-client';
import { McpElicitations } from '../mcp/mcp-elicitations';
import type { McpFailureReason } from '../mcp/mcp-failure';
import {
  answerParts,
  scriptValueOf,
  toOutcome,
  type AuthRequiredReason,
  type McpCallEnd,
  type McpImage,
  type McpLink,
  type McpOutcome,
} from '../mcp/mcp-outcome';
import { sendToMcp } from '../mcp/mcp-send';
import { McpSignIn, type SignInOutcome } from '../mcp/mcp-sign-in';
import type { McpCallScope } from '../mcp/mid-step-questions';
import type {
  AgentToolDefinition,
  SkillRead,
} from '../session/history-entries';
import { recordedMcpCall } from '../training/training-tree';

import { MCP_ARGS_SCHEMA, type McpCall, type ResolvedCall } from './call-check';
import {
  cutText,
  maskValue,
  readToolResultSettings,
  resultForModel,
} from './results/large-result';
import type { BackgroundExecution } from './tool';
import { callTarget, loggedArgs } from './tool-registry';
import type { OutsideContext } from './tool-runner';
import { UNREAD_MESSAGE_REFUSAL, UnreadMessages } from './unread-messages';

/** How a tool call the runner ran ended; a refusal reached no external system. */
export type ToolExecution =
  | {
      readonly kind: 'done';
      readonly outcome: McpOutcome;
      readonly text: string;
      /** Why an MCP call got no answer; only with `transport_failure` and `unknown`. */
      readonly failureReason?: McpFailureReason;
      /** Why an action on the user's computer was cut off. */
      readonly interruption?: ToolInterruption;
      /** Script output of a `run_code` run: text of a successful run, `null` of a failed one. */
      readonly output?: string | null;
      /** The tools whose calls a code run of a training tree recorded and did not send, in call order. */
      readonly recorded?: readonly string[];
      /** The value a script gets for its call from code with `success` or `empty` (code-execution KD-2). */
      readonly fullResult?: { readonly value: unknown };
      /**
       * The full result the step's commit stores with the closing, secrets masked: of a direct MCP call with `success` or
       * `empty` and of a trainer's read whatever its length, of a code run only when the model got the wrapper.
       */
      readonly stored?: StoredToolResult;
      /** The child a `start_agent`-like call started. */
      readonly childAgentId?: string;
      /** The call's script goes on in its own task: closing the call leaves the run and its audit rows alone. */
      readonly background?: true;
      /** The skill and the version a successful `read_skill` call read. */
      readonly skill?: SkillRead;
      /** The tools a `load_tools` or `read_skill` call opened. */
      readonly tools?: readonly AgentToolDefinition[];
      /** The file a `save_file` call saved (conversation-files DC-10). */
      readonly file?: FileSummary;
      /** The app a `create_app` or `edit_app` call saved. */
      readonly app?: AppRef;
      /** The `ui://` widget the listing of a direct MCP call's tool named (chat-forms KD-5). */
      readonly resourceUri?: string;
      /** The links of a direct MCP call's answer, masked; the tools step numbers them (chat-elements KD-1, KD-2). */
      readonly links?: readonly McpLink[];
      /** The images of a direct MCP call's answer; the closing in the step's commit saves them as files (chat-elements KD-3). */
      readonly images?: readonly McpImage[];
    }
  | {
      readonly kind: 'refused';
      readonly reason: ToolRefusalReason;
      /** What the refusal's text names; absent when it names nothing. */
      readonly refusalDetail?: RefusalDetail | null;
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
  execution: ToolExecution | BackgroundExecution | AbortedExecution | NotSent,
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
          sources: execution.links?.length ?? 0,
          images: execution.images?.length ?? 0,
        },
      };
    case 'refused':
      return {
        level: 'info',
        message: 'tool call finished',
        fields: { ...fields, outcome: 'refused', reason: execution.reason },
      };
    case 'background':
      return {
        level: 'info',
        message: 'code run went to the background',
        fields: { ...fields, title: execution.task.title },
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

/**
 * The step a direct MCP call runs in: its signal and logger, its limit, the caller's session description and the
 * servers its earlier calls had no sign-in to.
 */
type DirectStep = Omit<OutsideContext, 'guard'>;

/** The step a script's MCP call runs in. */
type CodeStep = Pick<OutsideContext, 'signal' | 'logger'>;

/** The arguments of an MCP call as they go to the server. */
type McpArgs = Readonly<Record<string, unknown>>;

/** What differs between a direct call and a script's call. */
interface CallWay {
  /** Turns the call's end into its execution. */
  readonly finish: (end: McpCallEnd) => ToolExecution | Promise<ToolExecution>;
  /**
   * Asked once, when the server refused the call for want of an account: `signed_in` — the call goes out again;
   * otherwise why it does not.
   */
  readonly signIn: (
    args: McpArgs,
  ) => SignInOutcome | AuthRequiredReason | Promise<SignInOutcome>;
  /** The call answers its server's requests for data; absent — it declares none. */
  readonly elicitation?: (
    serverUrl: string,
    args: McpArgs,
  ) => McpElicitationHandler;
}

/**
 * Sends a call and, only when it ended `auth_required`, so the server did not run it, sends it once more after the
 * owner's sign-in, unless unread messages hold it. No other end is ever sent again: a changing call may have run.
 */
async function sendWithSignIn(
  send: () => ReturnType<typeof sendToMcp<CallToolResult>>,
  signIn: () => ReturnType<CallWay['signIn']>,
  isHeld: () => Promise<boolean>,
): Promise<
  | McpCallEnd
  | { readonly kind: 'server_gone' }
  | AbortedExecution
  | typeof UNREAD_MESSAGE_REFUSAL
> {
  const first = await send();
  if (first.kind !== 'auth_required') return first;
  const outcome = await signIn();
  if (outcome === 'aborted') return { kind: 'aborted' };
  if (outcome !== 'signed_in')
    return { kind: 'auth_required', reason: outcome };
  if (await isHeld()) return UNREAD_MESSAGE_REFUSAL;
  const second = await send();
  return second.kind === 'auth_required'
    ? { kind: 'auth_required', reason: 'rejected_again' }
    : second;
}

/** A script's call's answer: the whole text and, with `success` or `empty`, the value. */
function codeExecution(call: McpCall, response: McpCallEnd): ToolExecution {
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

/** The two ways an MCP call goes out: a direct call of the model, and a script's call. */
@Injectable()
export class McpCalls {
  constructor(
    /** Sends a call to its server with the credentials of the call. */
    @Inject(McpClient) private readonly client: Pick<McpClient, 'callTool'>,
    /** The credentials of the caller's owner, read just before the call. */
    @Inject(McpAccounts)
    private readonly accounts: Pick<McpAccounts, 'credentialsFor'>,
    /** `mcpCallTimeoutMs` bounds one call, the handshake included. */
    @Inject(AGENTS_CONFIG)
    private readonly config: Pick<AgentsConfig, 'mcpCallTimeoutMs'>,
    /**
     * The settings of large results, read on every direct call that ends `success` or `tool_error`: the threshold
     * decides whether the model gets the whole text or the wrapper.
     */
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    /** The logger's redaction by value: every MCP text the model gets and every stored result passes it. */
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
    /** Answers a server's request for data during a direct call of a user's turn. */
    @Inject(McpElicitations)
    private readonly elicitations: Pick<McpElicitations, 'answer'>,
    /** Asks the user to sign in when a direct call of his turn ended for want of an account. */
    @Inject(McpSignIn) private readonly signIn: Pick<McpSignIn, 'request'>,
    /** Asked before a changing call goes out again after a sign-in. */
    @Inject(UnreadMessages)
    private readonly unread: Pick<UnreadMessages, 'holdChangeOf'>,
  ) {}

  /** A direct call: its answer masked, a large one wrapped, the full result kept for the step's commit. */
  direct(
    call: McpCall,
    step: DirectStep,
  ): Promise<ToolExecution | AbortedExecution> {
    const attended = call.caller.attendance.kind === 'user';
    return this.send(call, step, {
      finish: (end) => this.directExecution(call, end, step.logger),
      signIn: (args) => {
        if (!attended) return 'nobody_attends';
        if (!step.signInHolds) return 'ask_to_connect';
        if (step.authRequiredServers.has(call.tool.mcp.server))
          return 'already_asked';
        return this.signIn.request(this.scopeOf(call, step, args));
      },
      ...(attended
        ? {
            elicitation: (serverUrl, args) =>
              this.elicitationOf(this.scopeOf(call, step, args), serverUrl),
          }
        : {}),
    });
  }

  /** A script's call: the whole text and, with `success` or `empty`, the value. */
  fromCode(
    call: McpCall,
    step: CodeStep,
  ): Promise<ToolExecution | AbortedExecution> {
    return this.send(call, step, {
      finish: (end) => codeExecution(call, end),
      signIn: () =>
        call.caller.attendance.kind === 'user'
          ? 'from_script'
          : 'nobody_attends',
    });
  }

  /**
   * Sends an MCP call with the owner's credentials (`sendToMcp`), once more after a sign-in (`sendWithSignIn`), and
   * turns its end into an execution with `way.finish`; the step's signal and a server gone since the check end it
   * before. The one place every MCP call goes out from: a training tree's call is first offered to `recordedMcpCall`.
   */
  private async send(
    call: McpCall,
    step: CodeStep,
    way: CallWay,
  ): Promise<ToolExecution | AbortedExecution> {
    const { signal } = step;
    if (signal.aborted) return { kind: 'aborted' };
    const args = MCP_ARGS_SCHEMA.parse(call.args);
    const recorded = recordedMcpCall(call, step.logger);
    if (recorded !== null) return recorded;
    const { server, tool, readOnly } = call.tool.mcp;
    try {
      const end = await sendWithSignIn(
        () =>
          sendToMcp(
            this.accounts,
            { server, ownerId: call.caller.ownerId },
            ({ url, auth }) =>
              this.client.callTool({
                url,
                auth,
                timeoutMs: this.config.mcpCallTimeoutMs,
                signal,
                request: { name: tool, arguments: args },
                ...(way.elicitation === undefined
                  ? {}
                  : { elicitation: way.elicitation(url, args) }),
              }),
          ),
        () => way.signIn(args),
        async () => !readOnly && (await this.unread.holdChangeOf(call.caller)),
      );
      if (signal.aborted || end.kind === 'aborted') return { kind: 'aborted' };
      if (end.kind === 'refused') return end;
      if (end.kind === 'server_gone')
        return { kind: 'refused', reason: 'tool_not_in_definition' };
      if (end.kind === 'auth_required')
        step.logger.info('mcp call ended without a sign-in', {
          agentId: call.caller.agentId,
          callId: call.callId,
          server,
          tool,
          reason: end.reason,
        });
      const execution = await way.finish(end);
      return signal.aborted ? { kind: 'aborted' } : execution;
    } catch (error) {
      if (signal.aborted) return { kind: 'aborted' };
      throw error;
    }
  }

  /**
   * A direct call's answer for the model: the text masked; a `success` longer than `storeFromChars` becomes the
   * wrapper, a `tool_error` is cut there; `success` and `empty` carry their full result for the step's commit. The
   * answer's links and images go apart from the text and the full result; the outcome is the whole answer's, so an
   * answer of links only is a `success`.
   */
  private async directExecution(
    call: McpCall,
    response: McpCallEnd,
    logger: Logger,
  ): Promise<ToolExecution> {
    const { server, tool, readOnly, resourceUri } = call.tool.mcp;
    const parts =
      response.kind === 'result'
        ? answerParts(response.result, this.mask)
        : undefined;
    const result = toOutcome(response, { server, readOnly }, parts?.shown);
    const done = {
      kind: 'done',
      outcome: result.outcome,
      ...(result.reason === undefined ? {} : { failureReason: result.reason }),
      ...(resourceUri === undefined ? {} : { resourceUri }),
    } as const;
    if (parts === undefined) return { ...done, text: result.text };
    const { shown, links, images } = parts;
    const text = this.mask(result.text);
    const answered = { ...done, links, images } as const;
    if (result.outcome === 'tool_error') {
      const { storeFromChars } = await readToolResultSettings(
        this.settingsRows,
      );
      return { ...answered, text: cutText(text, storeFromChars) };
    }
    const stored: StoredToolResult = {
      value: maskValue(scriptValueOf(shown), this.mask),
      text,
    };
    if (result.outcome === 'empty') return { ...answered, text, stored };
    const settings = await readToolResultSettings(this.settingsRows);
    const forModel = resultForModel(call.callId, stored, settings);
    if (forModel.stored !== undefined)
      logger.info('tool result wrapped', {
        callId: call.callId,
        server,
        tool,
        chars: text.length,
        previewChars: settings.previewChars,
      });
    return { ...answered, text: forModel.text, stored };
  }

  /**
   * What a direct call asks the user with in the middle of its step: every wait ends one call's time limit before the
   * step's, which leaves the time of a call to finish after the answer, or to go out again after a sign-in.
   */
  private scopeOf(
    call: McpCall,
    step: DirectStep,
    args: McpArgs,
  ): McpCallScope {
    const { agentId, ownerId, rootId } = call.caller;
    const { server, tool } = call.tool.mcp;
    return {
      agentId,
      ownerId,
      rootId,
      description: step.description,
      callId: call.callId,
      server,
      tool,
      args,
      signal: step.signal,
      waitUntil: step.deadline - this.config.mcpCallTimeoutMs,
      yieldSlot: step.yieldSlot,
      logger: step.logger,
    };
  }

  /** The answer of a direct call to its server's requests for data. */
  private elicitationOf(
    scope: McpCallScope,
    serverUrl: string,
  ): McpElicitationHandler {
    return {
      maxWaitMs: Math.max(0, scope.waitUntil - Date.now()),
      answer: (params, signal) =>
        this.elicitations.answer({ ...scope, serverUrl }, params, signal),
    };
  }
}
