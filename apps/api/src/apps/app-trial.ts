import { isDeepStrictEqual } from 'node:util';
import { type ASTNode, evaluate, walkAST } from '@openuidev/lang-core';
import {
  type AppFunctionTrialAnswer,
  type AppToolFailure,
  mcpToolNameParts,
} from '@overture-os/agents';
import type { AppBodyContent, AppFunction } from '@overture-os/contracts';
import { appProgramParser } from '../library/records/app-library';
import { literalName } from '../library/records/app-program';

/** What a tried call runs: a function of the version or a tool of an MCP server. */
type TrialTarget =
  | { readonly kind: 'function'; readonly fn: AppFunction }
  | {
      readonly kind: 'mcp_tool';
      readonly server: string;
      readonly tool: string;
    };

/** A call to try before its version is saved: the first Query that makes it, the name it calls and its arguments. */
export interface TrialCall {
  readonly statement: string;
  readonly name: string;
  readonly target: TrialTarget;
  /** `waits` — the arguments read another query's result, so there is nothing to call with before it. */
  readonly args:
    | { readonly kind: 'ready'; readonly input: unknown }
    | { readonly kind: 'waits'; readonly ast: ASTNode | null };
  readonly emptyArguments: readonly EmptyArgument[];
}

/** An argument the initial values of the variables leave empty, with the variable it is when it is one. */
interface EmptyArgument {
  readonly argument: string;
  readonly variable: string | null;
}

/**
 * The calls of functions and MCP tools the program's queries make, equal ones once, with their arguments evaluated
 * over the initial values of the `$variables`. A Mutation is not tried: it writes. A Query of the store is not tried:
 * it runs no code of the app and no tool.
 */
export function trialCalls(content: AppBodyContent): TrialCall[] {
  const { queryStatements, stateDeclarations } = appProgramParser.parse(
    content.program,
  );
  const calls: TrialCall[] = [];
  for (const query of queryStatements) {
    const name = literalName(query.toolAST);
    const target = name === null ? null : targetOf(name, content.functions);
    if (name === null || target === null) continue;
    const input =
      query.argsAST === null
        ? {}
        : evaluate(query.argsAST, {
            getState: (variable) => stateDeclarations[variable] ?? null,
            resolveRef: () => null,
          });
    const call: TrialCall = {
      statement: query.statementId,
      name,
      target,
      args:
        (query.waitFor ?? []).length > 0
          ? { kind: 'waits', ast: query.argsAST }
          : { kind: 'ready', input },
      emptyArguments: emptyArgumentsOf(query.argsAST, input),
    };
    if (!calls.some((other) => sameCall(other, call))) calls.push(call);
  }
  return calls;
}

/** The arguments of a call that read a variable and are `null`, "" or an empty list with its initial value. */
function emptyArgumentsOf(
  ast: ASTNode | null,
  input: unknown,
): EmptyArgument[] {
  if (ast?.k !== 'Obj' || !isPlainObject(input)) return [];
  return ast.entries.flatMap(([argument, node]) => {
    const value = input[argument] ?? null;
    const empty =
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    if (!empty || !readsVariable(node)) return [];
    return [{ argument, variable: node.k === 'StateRef' ? node.n : null }];
  });
}

function readsVariable(ast: ASTNode): boolean {
  let reads = false;
  walkAST(ast, (node) => {
    reads ||= node.k === 'StateRef';
  });
  return reads;
}

function targetOf(
  name: string,
  functions: readonly AppFunction[],
): TrialTarget | null {
  const fn = functions.find((candidate) => candidate.name === name);
  if (fn !== undefined) return { kind: 'function', fn };
  const parts = mcpToolNameParts(name);
  return parts === null ? null : { kind: 'mcp_tool', ...parts };
}

function sameCall(a: TrialCall, b: TrialCall): boolean {
  return (
    a.name === b.name &&
    codeOf(a.target) === codeOf(b.target) &&
    isDeepStrictEqual(a.args, b.args)
  );
}

function codeOf(target: TrialTarget): string | null {
  return target.kind === 'function' ? target.fn.code : null;
}

/** The calls of an edited version the current one does not make as they are. A change of the layout alone tries nothing. */
export function changedTrialCalls(
  next: readonly TrialCall[],
  current: readonly TrialCall[],
): TrialCall[] {
  return next.filter(
    (call) => !current.some((before) => sameCall(before, call)),
  );
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The longest description of one call's result, or of its failures together, the model reads. */
const RESULT_MAX_CHARS = 600;

/**
 * The shape of a returned value for the model: the keys of an object with their shapes, a list as the shape of its
 * first item with its length — so an empty list or a zero shows — and a scalar as its value when short. Two levels
 * deep; deeper is `…`.
 */
function shapeOf(value: unknown, depth = 0): string {
  if (Array.isArray(value))
    return value.length === 0
      ? '[] (empty)'
      : `[${shapeOf(value[0], depth + 1)}] × ${value.length}`;
  if (isPlainObject(value)) {
    if (depth >= 2) return '{…}';
    const fields = Object.entries(value).map(
      ([key, field]) => `${key}: ${shapeOf(field, depth + 1)}`,
    );
    return `{${fields.join(', ')}}`;
  }
  if (typeof value === 'string')
    return value.length <= 40 ? JSON.stringify(value) : 'string';
  return String(value);
}

/** Why a call gave no data: the tool, unless the function itself stopped, the reason and the words of the server or the script. */
interface TrialFailure {
  readonly tool: string | null;
  readonly reason: string;
  readonly text: string | null;
}

/**
 * What a trial gave: the call's value; a failure with its cause — an error of the app, something outside it, or
 * unclear which; or no trial for lack of arguments.
 */
export type TrialOutcome =
  | { readonly kind: 'value'; readonly value: unknown }
  | {
      readonly kind: 'failed';
      readonly cause: 'app' | 'external' | 'unclear';
      readonly failures: readonly TrialFailure[];
    }
  | { readonly kind: 'not_tried' };

/** A tried call with what it gave. */
export interface TrialResult {
  readonly statement: string;
  readonly name: string;
  readonly emptyArguments: readonly EmptyArgument[];
  readonly outcome: TrialOutcome;
}

/** The outcome of a call whose arguments are not an object: the open app cannot send it either. */
export const INVALID_ARGUMENTS: TrialOutcome = {
  kind: 'failed',
  cause: 'app',
  failures: [
    {
      tool: null,
      reason: 'invalid_arguments',
      text: 'the arguments of a call are an object',
    },
  ],
};

/** The outcome of failed MCP calls: the server's own error and a tool that is not a read one are errors of the app. */
export function toolsFailed(failures: readonly AppToolFailure[]): TrialOutcome {
  const byApp = failures.some(
    ({ reason }) => reason === 'tool_error' || reason === 'not_read_only',
  );
  return { kind: 'failed', cause: byApp ? 'app' : 'external', failures };
}

/**
 * The outcome of a function's trial. A tool that gave no data decides first, whatever the code then did. The cause is
 * unclear when the trial itself stood in the way: a tool did not answer in time, a store write was rejected, or the
 * sandbox broke.
 */
export function functionOutcome({
  answer,
  toolFailures,
  unansweredTool,
  writeRejected,
}: AppFunctionTrialAnswer): TrialOutcome {
  if (toolFailures.length > 0) return toolsFailed(toolFailures);
  switch (answer.kind) {
    case 'value':
      return { kind: 'value', value: answer.value };
    case 'failed': {
      const { reason, text } = answer;
      const waited = reason === 'timeout' && unansweredTool !== null;
      const unclear =
        waited ||
        (reason === 'exception' && writeRejected) ||
        reason === 'crashed';
      return {
        kind: 'failed',
        cause: unclear ? 'unclear' : 'app',
        failures: [
          {
            tool: null,
            reason,
            text: waited ? `no answer from ${unansweredTool} in time` : text,
          },
        ],
      };
    }
    case 'refused':
    case 'aborted':
      throw new Error(`a trial ended as ${answer.kind} without a failed tool`);
  }
}

/** Whether the trial found an error of the app itself. */
export function hasAppError(trial: readonly TrialResult[]): boolean {
  return trial.some(
    ({ outcome }) => outcome.kind === 'failed' && outcome.cause === 'app',
  );
}

const CAUSE_LABELS = {
  app: 'FAILED, an error of the app',
  external: 'gave no data, a cause outside the app',
  unclear: 'FAILED, the cause is unclear',
} as const;

function failureText({ tool, reason, text }: TrialFailure): string {
  const what = tool === null ? reason : `${tool} ${reason}`;
  return text === null || text === '' ? what : `${what}: ${text}`;
}

/** Why an error of the app may come from empty arguments, and what to do; nothing when none was empty. */
function emptyArgumentsText(empty: readonly EmptyArgument[]): string {
  if (empty.length === 0) return '';
  const names = empty.map(({ argument, variable }) =>
    variable === null ? argument : `${argument} (${variable})`,
  );
  return `. The initial values of the variables left these arguments empty: ${names.join(', ')}. Give each variable an initial value the call works with, or make the call accept an empty one`;
}

function resultLine({
  statement,
  name,
  emptyArguments,
  outcome,
}: TrialResult): string {
  const call = `- ${statement} (${name})`;
  switch (outcome.kind) {
    case 'value':
      return `${call} returned ${shapeOf(outcome.value).slice(0, RESULT_MAX_CHARS)}`;
    case 'failed':
      return `${call} ${CAUSE_LABELS[outcome.cause]}: ${outcome.failures.map(failureText).join('; ').slice(0, RESULT_MAX_CHARS)}${outcome.cause === 'app' ? emptyArgumentsText(emptyArguments) : ''}`;
    case 'not_tried':
      return `${call} was not tried: it reads another query's result`;
  }
}

/** What to do about an error of the app once its version is saved. */
export const FIX_SAVED_APP =
  'Errors of the app: the app is saved, but these calls do not work. Fix them with edit_app.';

/** What to do about an error of the app that stopped an edit; `openVersion` stays the active one. */
export function resendEdit(openVersion: number): string {
  return `Errors of the app: the edit is not saved, version ${openVersion} stays open. Fix these calls and send the whole edit again with edit_app, not only the fix.`;
}

/**
 * The trial's lines the model reads: each tried call with the shape of its value or its failure, then what to do about
 * each cause met; `appErrorAdvice` is that for an error of the app. Empty without a call to try.
 */
export function trialReport(
  trial: readonly TrialResult[],
  appErrorAdvice: string,
): string {
  if (trial.length === 0) return '';
  const failed = trial.flatMap(({ outcome }) =>
    outcome.kind === 'failed' ? [outcome] : [],
  );
  const causes = new Set(failed.map(({ cause }) => cause));
  const noAccess = failed.some(({ failures }) =>
    failures.some(({ reason }) => reason === 'no_access'),
  );
  return [
    'Trial run of the new and changed calls, with the initial values of the variables (store writes are not run):',
    ...trial.map(resultLine),
    ...(causes.has('app') ? [appErrorAdvice] : []),
    ...(causes.has('external')
      ? [
          'Causes outside the app: do not change the app for these calls; tell the user which call gave no data and why.',
        ]
      : []),
    ...(noAccess
      ? [
          "no_access: check the tool's name. It may be wrong, then fix it; or the user has no right to the tool.",
        ]
      : []),
    ...(causes.has('unclear')
      ? [
          'Unclear causes: the app may or may not be at fault. Check these calls and fix them only if you see the error in them.',
        ]
      : []),
    ...(failed.length === 0
      ? [
          'If each shape matches the data the app should show, the app is ready: stop editing and tell the user. An empty list or zeros where data is expected means the answer is read wrongly: fix it with edit_app.',
        ]
      : []),
  ].join('\n');
}
