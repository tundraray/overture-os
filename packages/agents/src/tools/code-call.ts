import type { Logger } from '@overture-os/common';
import type {
  RunCodeArgs,
  ToolOutcome,
  ToolRefusalReason,
} from '@overture-os/contracts';

import {
  type AccessAudit,
  type AccessGate,
  OwnerDisabledError,
  type ToolAccess,
} from '../access-gate';
import { isMcpToolName } from '../mcp/mcp-tool';
import { checkCall, type McpCall, reportCheck } from './call-check';
import type { CanCallEntry } from './run-code/can-call';
import type { ToolCaller } from './tool';
import {
  type AbortedExecution,
  callLog,
  type LoggedCall,
  type McpCalls,
  type ToolExecution,
} from './tool-execution';
import { isMcp, targetOfName, type ToolRegistry } from './tool-registry';

/** A script's request to call a tool: the name from the model's tool list and the arguments. */
export interface CodeCallRequest {
  readonly name: string;
  readonly args: unknown;
}

/** What a call from code is checked against (code-execution KD-2, KD-8, KD-10). */
export interface CodeCallScope {
  /** The calling agent of the run; the call goes out on behalf of its owner. */
  readonly caller: ToolCaller;
  readonly runClass: RunCodeArgs['class'];
  /** The confirmed "Can call" list; a `write` run always has it. */
  readonly confirmedCalls?: readonly CanCallEntry[];
  /** `callId` of the `run_code` call: the run the request belongs to. */
  readonly callId: string;
  readonly signal: AbortSignal;
  readonly logger: Logger;
}

/** Whether the owner may call this tool, asked with its effective class: the answer of `AccessGate.tools` for him. */
type PairAllowed = Extract<ToolAccess, { readonly kind: 'allowed' }>['allows'];

/** Refusals of a call from code written as `access_denied`: no right, or the admin switched the tool off. */
type AccessRefusal = 'no_access' | 'tool_disabled';

/**
 * The gate's answer for the caller's owner, asked right before a script's call starts: a disabled owner is logged
 * and thrown as `OwnerDisabledError`, so the call does not start.
 */
async function pairsOf(
  access: Pick<AccessGate, 'tools'>,
  callId: string,
  caller: ToolCaller,
  logger: Logger,
): Promise<PairAllowed> {
  const answer = await access.tools(caller.ownerId);
  if (answer.kind === 'allowed') return answer.allows;
  logger.warn('access gate refused a tool call', {
    ownerId: caller.ownerId,
    agentId: caller.agentId,
    callId,
    reason: 'owner_disabled',
  });
  throw new OwnerDisabledError(caller.ownerId);
}

/** The one `access_denied` record of a `no_access` or `tool_disabled` of a call from code (KD-6), and its log line. */
async function auditAccessRefusal(
  audit: AccessAudit,
  call: { readonly callId: string; readonly caller: ToolCaller },
  target: { readonly server: string; readonly tool: string },
  reason: AccessRefusal,
  logger: Logger,
): Promise<void> {
  logger.warn('tool call refused before the send', {
    ownerId: call.caller.ownerId,
    agentId: call.caller.agentId,
    callId: call.callId,
    server: target.server,
    tool: target.tool,
    reason,
  });
  await audit({
    kind: 'access_denied',
    actor: call.caller.ownerId,
    objectType: 'tool',
    objectId: `${target.server}/${target.tool}`,
    outcome: 'rejected',
    reason,
  });
}

/** A refused call from code: the text names the tool, the reason and the run class. */
export interface CodeCallRefusal {
  readonly kind: 'refused';
  readonly reason: ToolRefusalReason;
  readonly text: string;
}

/**
 * How a call from code ended: a refusal, the step's signal, or the MCP outcome; `fullResult` holds the
 * whole value of `success`/`empty`; a `tool_error` or `transport_failure` has an empty text (its text
 * is only in the run log); an `unknown` keeps the platform's text that the action may have run.
 */
export type CodeCallExecution =
  Extract<ToolExecution, { kind: 'done' }> | CodeCallRefusal | AbortedExecution;

/**
 * The text of a refused call from code: it names the tool, the reason and the run class
 * (code-execution «Error handling», AC-05.5, AC-03.7).
 */
function codeRefusalText(
  tool: string,
  reason: ToolRefusalReason,
  runClass: RunCodeArgs['class'],
): string {
  const run = `${runClass} run`;
  switch (reason) {
    case 'not_in_confirmed_script':
      return `${tool}: the tool is not in the confirmed code (${reason}, ${run})`;
    case 'changing_in_read_run':
      return `${tool}: the tool is not marked read-only, and a ${run} only reads (${reason})`;
    default:
      return `${tool}: refused, ${reason} (${run})`;
  }
}

/**
 * Outcomes whose text a script does not get: a server's text, or the platform's failure text when the reason
 * is enough; `unknown` and `auth_required` keep the platform's own text.
 */
const HIDDEN_TEXT_OUTCOMES: ReadonlySet<ToolOutcome> = new Set([
  'tool_error',
  'transport_failure',
]);

/**
 * A call from code the server did not answer with a value: the script gets the outcome and reason
 * only, never the server's text, which may carry a secret; the full response goes to the run log as
 * one warning, where the logger masks the known secrets.
 */
function withoutServerText(
  execution: CodeCallExecution,
  call: LoggedCall,
  logger: Logger,
): CodeCallExecution {
  if (
    execution.kind !== 'done' ||
    !HIDDEN_TEXT_OUTCOMES.has(execution.outcome)
  ) {
    return execution;
  }
  logger.warn(
    'tool call from code failed; its response is hidden from the script',
    {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      outcome: execution.outcome,
      reason: execution.failureReason ?? null,
      response: execution.text,
    },
  );
  return { ...execution, text: '' };
}

/** The check and the run of a script's call: `ToolRunner.callFromCode`. */
export function createCodeCall(options: {
  readonly access: Pick<AccessGate, 'tools'>;
  readonly audit: AccessAudit;
  readonly callMcp: McpCalls['fromCode'];
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
}): (
  request: CodeCallRequest,
  scope: CodeCallScope,
) => Promise<CodeCallExecution> {
  const { access, audit, callMcp, registry } = options;

  /** The filters of the call-from-code check (design-code-execution.md) in their order, then the MCP call itself. */
  async function checkAndCallFromCode(
    request: CodeCallRequest,
    scope: CodeCallScope,
  ): Promise<CodeCallExecution> {
    const { name } = request;
    const refuse = (
      reason: ToolRefusalReason,
      detail?: string,
    ): CodeCallRefusal => {
      const text = codeRefusalText(name, reason, scope.runClass);
      // DC-2: a refusal for the arguments carries the same error a direct call's refusal does.
      return {
        kind: 'refused',
        reason,
        text: detail === undefined ? text : `${text}: ${detail}`,
      };
    };
    // A script calls MCP tools only: a tool of the platform — `run_code`, a script, a runtime tool — never (DC-5).
    if (!isMcpToolName(name)) return refuse('not_callable_from_code');
    const confirmed = scope.confirmedCalls?.find(
      (entry) => entry.name === name,
    );
    if (scope.runClass === 'write' && confirmed === undefined) {
      return refuse('not_in_confirmed_script');
    }
    // One answer of the gate for this call: `checkCall` decides with it, and nothing is asked again before the send.
    const allows = await pairsOf(
      access,
      scope.callId,
      scope.caller,
      scope.logger,
    );
    // Read for every call: a tool switched off or taken away during a long run is refused from the next call on.
    const tools = await registry.declaredMcpTools(scope.caller.servers);
    // Before the rights: a switched-off tool is refused alike for everyone, the super-administrator included (KD-2).
    const listed = tools.find((tool) => tool.name === name);
    if (listed !== undefined) {
      const denied: AccessRefusal | null = !listed.mcp.enabled
        ? 'tool_disabled'
        : allows(listed.mcp)
          ? null
          : 'no_access';
      if (denied !== null) {
        await auditAccessRefusal(
          audit,
          scope,
          listed.mcp,
          denied,
          scope.logger,
        );
        return refuse(denied);
      }
    }
    const checked = checkCall(
      { callId: scope.callId, toolName: name, args: request.args },
      { sessionTools: tools, caller: scope.caller },
    );
    await reportCheck(
      checked,
      { callId: scope.callId, ...targetOfName(name) },
      { ownerId: scope.caller.ownerId, logger: scope.logger, audit },
    );
    if (checked.kind === 'refused') return refuse(checked.reason, checked.text);
    const { call } = checked;
    if (!isMcp(call.tool)) {
      // The list read above holds MCP tools only; another tool here is a defect of the platform, not a script's error.
      throw new Error(`Tool ${name} of a server's list is not an MCP tool`);
    }
    if (scope.runClass === 'read' && !call.tool.mcp.readOnly) {
      return refuse('changing_in_read_run');
    }
    // The user confirmed a tool the card showed as reading; since then it became a changing one.
    if (confirmed?.changes === false && !call.tool.mcp.readOnly) {
      return refuse(
        'not_in_confirmed_script',
        'it was confirmed as a reading tool and changes data now',
      );
    }
    const mcpCall: McpCall = { ...call, tool: call.tool };
    const execution = await callMcp(mcpCall, scope);
    return execution.kind === 'refused' ? refuse(execution.reason) : execution;
  }

  return async (request, scope) => {
    const startedAt = Date.now();
    const logged: LoggedCall = {
      callId: scope.callId,
      ...targetOfName(request.name),
      args: request.args,
    };
    const execution = await checkAndCallFromCode(request, scope);
    const { level, message, fields } = callLog(logged, execution, startedAt);
    scope.logger[level](message, fields);
    return withoutServerText(execution, logged, scope.logger);
  };
}
