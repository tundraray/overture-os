import type {
  FailReason,
  RunLimits,
  RunOutcome,
} from '@overture-os/code-runner';
import type {
  AppFunctionFailReason,
  McpAppRefusalReason,
} from '@overture-os/contracts';

import type { CodeRunConfig } from '../shared';

/**
 * The rules of an app function's run: its limits and how its end
 * becomes the answer of its route.
 */

const MIB = 1024 * 1024;

/** The time limit of a function: an open screen waits for its answer. */
export const APP_FUNCTION_TIMEOUT_MS = 30_000;

/** The first MCP call of a run the rights refused: the call's name `mcp__<server>__<tool>` and why. */
export interface AppToolRefusal {
  readonly reason: McpAppRefusalReason;
  readonly tool: string;
}

/**
 * How a function run ended for its route: the function's value; no value, with the reason the web tells apart and
 * the script's message; a crash after a refused MCP call, answered as that call; or a client gone, with no answer.
 */
export type AppFunctionAnswer =
  | { readonly kind: 'value'; readonly value: unknown }
  | {
      readonly kind: 'failed';
      readonly reason: AppFunctionFailReason;
      readonly text: string | null;
    }
  | ({ readonly kind: 'refused' } & AppToolRefusal)
  | { readonly kind: 'aborted' };

/**
 * The limits of an app's run: its own time, the memory of the sandbox settings; the result and every byte budget of
 * the protocol equal the memory limit, so only time and memory stop a function.
 */
export function appRunLimits({
  memoryMb,
}: Pick<CodeRunConfig, 'memoryMb'>): RunLimits {
  const memoryBytes = memoryMb * MIB;
  return {
    timeoutMs: APP_FUNCTION_TIMEOUT_MS,
    memoryMb,
    resultMaxBytes: memoryBytes,
    frameMaxBytes: memoryBytes,
    runFramesMaxBytes: memoryBytes,
    callArgsMaxBytes: memoryBytes,
    runArgsMaxBytes: memoryBytes,
    runDataMaxBytes: memoryBytes,
  };
}

/**
 * The executor's reasons as the route answers them: a too large result is memory (the result limit is the memory
 * limit); a broken run is `crashed`. An app's run counts no calls and has no slot limit, so `call_limit` and `busy`
 * cannot happen and are `crashed` too.
 */
const ROUTE_REASONS: Readonly<
  Record<Exclude<FailReason, 'aborted'>, AppFunctionFailReason>
> = {
  timeout: 'timeout',
  memory: 'memory',
  syntax: 'syntax',
  exception: 'exception',
  result_not_json: 'result_not_json',
  result_too_large: 'memory',
  protocol: 'crashed',
  handler_failed: 'crashed',
  crashed: 'crashed',
  call_limit: 'crashed',
  busy: 'crashed',
};

const CRASHED = { kind: 'failed', reason: 'crashed', text: null } as const;

/**
 * The answer of a run: a script that threw after the rights refused one of its MCP calls answers as a direct call to
 * the first refused tool; a script that handled the refusal and returned answers its value.
 */
export function appFunctionAnswer(
  outcome: RunOutcome,
  refusal: AppToolRefusal | null,
): AppFunctionAnswer {
  if (outcome.status === 'returned') return returnedAnswer(outcome.value);
  if (outcome.reason === 'aborted') return { kind: 'aborted' };
  if (outcome.reason === 'exception' && refusal !== null) {
    return { kind: 'refused', ...refusal };
  }

  return {
    kind: 'failed',
    reason: ROUTE_REASONS[outcome.reason],
    text: outcome.text,
  };
}

/** The executor is not trusted: a result that is not JSON is a broken run. */
function returnedAnswer(json: string | null): AppFunctionAnswer {
  if (json === null) return { kind: 'value', value: null };

  try {
    return { kind: 'value', value: JSON.parse(json) as unknown };
  } catch {
    return CRASHED;
  }
}
