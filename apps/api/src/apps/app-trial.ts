import { evaluate } from '@openuidev/lang-core';
import type { AppFunctionTrialAnswer } from '@overture-os/agents';
import type { AppContent, AppFunction } from '@overture-os/contracts';
import { appProgramParser } from '../library/records/app-library';
import { literalName } from '../library/records/app-program';

/** A function to try before its version is saved, with the input its first Query gives it; `null` — none to give. */
export interface TrialCall {
  readonly fn: AppFunction;
  readonly input: Record<string, unknown> | null;
}

/**
 * The functions the program's queries call, each with the input of the first Query that calls it: its arguments
 * evaluated over the initial values of the `$variables`. A Query that reads another query's result has no input before
 * that result, so its function is not tried. A function only a Mutation calls is not tried: it writes.
 */
export function trialCalls(content: AppContent): TrialCall[] {
  const { queryStatements, stateDeclarations } = appProgramParser.parse(
    content.program,
  );
  return content.functions.flatMap((fn) => {
    const query = queryStatements.find(
      (statement) => literalName(statement.toolAST) === fn.name,
    );
    if (query === undefined) return [];
    if ((query.waitFor ?? []).length > 0) return [{ fn, input: null }];
    const input =
      query.argsAST === null
        ? {}
        : evaluate(query.argsAST, {
            getState: (name) => stateDeclarations[name] ?? null,
            resolveRef: () => null,
          });
    return [{ fn, input: isPlainObject(input) ? input : null }];
  });
}

/**
 * The calls of an edited version whose trial could differ from the current version's: a new function, a function whose
 * code changed, or one its Query now gives another input. A change of the layout alone tries nothing.
 */
export function changedTrialCalls(
  next: readonly TrialCall[],
  current: readonly TrialCall[],
): TrialCall[] {
  return next.filter((call) => {
    const before = current.find(({ fn }) => fn.name === call.fn.name);
    return (
      before === undefined ||
      before.fn.code !== call.fn.code ||
      JSON.stringify(before.input) !== JSON.stringify(call.input)
    );
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The longest description of one function's result the model reads. */
const SHAPE_MAX_CHARS = 600;

/**
 * The shape of a returned value for the model: the keys of an object with their shapes, a list as the shape of its
 * first item with its length — so an empty list or a zero shows — and a scalar as its value when short. Two levels
 * deep; deeper is `…`.
 */
export function shapeOf(value: unknown, depth = 0): string {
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

/**
 * What a trial gave: the function's value, its code's failure, a tool that failed or refused under it — not the code's
 * error, whatever the code then did — or no trial for lack of an input.
 */
export type TrialOutcome =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'failed'; readonly text: string }
  | {
      readonly kind: 'tool_failed';
      readonly failures: AppFunctionTrialAnswer['toolFailures'];
    }
  | { readonly kind: 'not_tried' };

/** A trial's answer as the model reads it: a tool's failure first, then the value or why the function gave none. */
export function trialOutcomeOf({
  answer,
  toolFailures,
}: AppFunctionTrialAnswer): TrialOutcome {
  if (toolFailures.length > 0)
    return { kind: 'tool_failed', failures: toolFailures };
  switch (answer.kind) {
    case 'value':
      return { kind: 'value', value: answer.value };
    case 'failed':
      return {
        kind: 'failed',
        text:
          answer.text === null
            ? answer.reason
            : `${answer.reason}: ${answer.text}`,
      };
    case 'refused':
      return {
        kind: 'failed',
        text: `${answer.tool} refused: ${answer.reason}`,
      };
    case 'aborted':
      return { kind: 'failed', text: 'aborted' };
  }
}

/**
 * The trial's lines the model reads after a save: each function tried, with the shape of its value or its failure, and
 * what to do next — a tool's failure is not the code's, so it is not fixed by an edit; a passed trial ends the edits.
 * Empty without a function to try.
 */
export function trialReport(
  outcomes: readonly {
    readonly name: string;
    readonly outcome: TrialOutcome;
  }[],
): string {
  if (outcomes.length === 0) return '';
  const lines = outcomes.map(({ name, outcome }) => {
    switch (outcome.kind) {
      case 'value':
        return `- ${name} returned ${shapeOf(outcome.value).slice(0, SHAPE_MAX_CHARS)}`;
      case 'failed':
        return `- ${name} FAILED: ${outcome.text}`;
      case 'tool_failed':
        return `- ${name}: the tool failed under it: ${outcome.failures
          .map(({ tool, reason }) => `${tool} (${reason ?? 'no reason'})`)
          .join(', ')}`;
      case 'not_tried':
        return `- ${name} was not tried: its Query reads another query's result`;
    }
  });
  const kinds = new Set(outcomes.map(({ outcome }) => outcome.kind));
  const next = kinds.has('tool_failed')
    ? 'A tool failed or refused in the trial: this is not an error in your code. Do not edit the app for it: tell the user which tool did not answer, and stop.'
    : kinds.has('failed')
      ? 'Fix the failed functions with edit_app.'
      : 'If each shape matches the data the app should show, the app is ready: stop editing and tell the user. An empty list or zeros where data is expected means a function reads the tool answer wrongly: fix it with edit_app.';
  return [
    'Trial run of the functions whose code or input changed, with the initial values of the variables (store writes are not run):',
    ...lines,
    next,
  ].join('\n');
}
