import { ZodError } from 'zod';
import {
  AppFunctionFailReasonSchema,
  McpAppFailureReasonSchema,
  McpAppRefusalReasonSchema,
  McpAppToolResultSchema,
  type McpAppRefusalReason,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import { isApiRequestError } from '@overture-os/client';

/** Why a call failed when no text of the tool or the function says it: a catalogue text names it. */
export type FailureCause =
  | 'function_not_found'
  | 'function_failed'
  | 'crashed'
  | 'tool_failed'
  | 'server_down'
  | 'server_account'
  | 'invalid_call'
  | 'record_gone'
  | 'network'
  | 'other';

/** A failed call as a block or a control shows it. */
export type CallFailure =
  | { kind: 'refused'; reason: McpAppRefusalReason; tool: string }
  /**
   * How a plugin's action or reading ended without success: `text` — the whole sentence; `reason` — why it was
   * refused, `null` when it was not or the reason is not known.
   */
  | {
      kind: 'plugin_action';
      text: string;
      reason: ToolRefusalReason | null;
    }
  | { kind: 'limit'; reason: 'timeout' | 'memory'; timeoutSeconds: number }
  | { kind: 'error'; reason: { text: string } | { cause: FailureCause } };

/** Where a call stands in the program: the statement that made it and the call's full name. */
export type CallPlace = { statement: string; call: string };

/** A failed call with its place in the program. */
export type PlacedFailure = CallFailure & CallPlace;

/**
 * How a call of the program ended. `unavailable` — the app is gone for the viewer, and the whole screen says so;
 * `consent_required` — the viewer has not consented to the app's version, and the consent screen comes back; `stopped`
 * — the conversation was stopped before a pressed action ran.
 */
export type CallOutcome =
  | { kind: 'ok' }
  | { kind: 'unavailable' }
  | { kind: 'consent_required' }
  | { kind: 'stopped' }
  | CallFailure;

const OK: CallOutcome = { kind: 'ok' };

/** The tool's name without its `mcp__<server>__` prefix. */
const toolName = (call: string): string => call.replace(/^mcp__.*?__/, '');

const FAILURE_CAUSE: Record<string, FailureCause> = {
  APP_FUNCTION_NOT_FOUND: 'function_not_found',
  ACTION_NOT_FOUND: 'function_not_found',
  APP_RECORD_NOT_FOUND: 'record_gone',
  VALIDATION_FAILED: 'invalid_call',
};

const errorOf = (cause: FailureCause): CallFailure => ({
  kind: 'error',
  reason: { cause },
});

/** The outcome of a call the route answered with an error, or that never reached it. */
export function failedCall(error: unknown): CallOutcome {
  // The program's arguments did not pass the store operation's schema before the request.
  if (error instanceof ZodError) return errorOf('invalid_call');
  if (!isApiRequestError(error)) return errorOf('other');
  if (error.kind === 'network') return errorOf('network');
  switch (error.code) {
    case 'RECORD_NOT_FOUND':
      return { kind: 'unavailable' };
    case 'APP_CONSENT_REQUIRED':
      return { kind: 'consent_required' };
    case 'MCP_APP_REFUSED': {
      const reason = McpAppRefusalReasonSchema.safeParse(error.reason);
      return reason.success && error.tool !== undefined
        ? { kind: 'refused', reason: reason.data, tool: toolName(error.tool) }
        : errorOf('other');
    }
    case 'APP_FUNCTION_FAILED': {
      const reason = AppFunctionFailReasonSchema.safeParse(error.reason);
      if (
        reason.success &&
        (reason.data === 'timeout' || reason.data === 'memory') &&
        error.timeoutSeconds !== undefined
      )
        return {
          kind: 'limit',
          reason: reason.data,
          timeoutSeconds: error.timeoutSeconds,
        };
      if (reason.data === 'crashed') return errorOf('crashed');
      return typeof error.text === 'string' && error.text !== ''
        ? { kind: 'error', reason: { text: error.text } }
        : errorOf('function_failed');
    }
    case 'MCP_APP_FAILED':
      return errorOf(
        McpAppFailureReasonSchema.safeParse(error.reason).data ===
          'auth_required'
          ? 'server_account'
          : 'server_down',
      );
    default:
      return errorOf(
        (error.code === undefined ? undefined : FAILURE_CAUSE[error.code]) ??
          'other',
      );
  }
}

/** The outcome of a call the route answered: an MCP tool's result with `isError` is an error with its text. */
export function succeededCall(value: unknown, tool: boolean): CallOutcome {
  if (!tool) return OK;
  const result = McpAppToolResultSchema.safeParse(value);
  if (!result.success || result.data.isError !== true) return OK;
  const text = result.data.content
    .flatMap((part) =>
      typeof part === 'object' &&
      part !== null &&
      'text' in part &&
      typeof part.text === 'string'
        ? [part.text]
        : [],
    )
    .join('\n');
  return text === ''
    ? errorOf('tool_failed')
    : { kind: 'error', reason: { text } };
}

/** One query a block reads: whether it runs, how its current call ended, and whether it repeats on an interval. */
export type BlockQuery = {
  loading: boolean;
  /** The outcome of the call with the query's current arguments; none before it ended once. */
  outcome: (CallOutcome & CallPlace) | undefined;
  interval: boolean;
};

export type BlockState =
  | { kind: 'loading' }
  | { kind: 'data'; reloading: boolean }
  | { kind: 'empty'; reloading: boolean }
  | PlacedFailure;

const SEVERITY: Record<CallFailure['kind'], number> = {
  refused: 3,
  plugin_action: 3,
  limit: 2,
  error: 1,
};

/** Whether a call failed in a way a block or a control shows. */
export const isFailure = <Outcome extends CallOutcome>(
  outcome: Outcome | undefined,
): outcome is Outcome & CallFailure =>
  outcome !== undefined && outcome.kind in SEVERITY;

const isEmptyValue = (value: unknown): boolean =>
  value == null || (Array.isArray(value) && value.length === 0);

/**
 * The state of a block with data from the queries it reads, its sources among them, and the
 * values of its props that come from them. The worst settled failure wins. Until every query has ended once the block
 * loads; once it has shown data, a re-read keeps the data, with the indicator unless an interval repeats the same call.
 */
export function blockState({
  queries,
  values,
  shown,
}: {
  queries: readonly BlockQuery[];
  values: readonly unknown[];
  /** Whether the block shows data or «empty» since its last failure. */
  shown: boolean;
}): BlockState {
  const failures = queries
    .filter((query) => !query.loading)
    .map((query) => query.outcome)
    .filter(isFailure);
  if (failures.length > 0)
    return failures.reduce((worst, failure) =>
      SEVERITY[failure.kind] > SEVERITY[worst.kind] ? failure : worst,
    );
  const pending = queries.some(
    (query) =>
      query.loading ||
      query.outcome === undefined ||
      query.outcome.kind === 'unavailable' ||
      query.outcome.kind === 'consent_required',
  );
  if (pending && !shown) return { kind: 'loading' };
  const kind =
    values.length > 0 && values.every(isEmptyValue) ? 'empty' : 'data';
  return {
    kind,
    reloading: queries.some(
      (query) =>
        query.loading && (query.outcome === undefined || !query.interval),
    ),
  };
}
