import type { SettingsValue } from '@overture-os/contracts';

import type { ToolRunResult } from '../tool';

import { resultForModel } from './large-result';

function isEmptyContainer(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;

  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 0
  );
}

/**
 * A JSON value a script returned as the model gets it: a string as it is; `null` or an empty string — `empty` with no
 * text; an empty array or object — `empty` with `[]` or `{}`; any other value — `success` with its JSON.
 */
export function valueResult(value: unknown): {
  readonly outcome: 'success' | 'empty';
  readonly text: string;
} {
  if (value === null || value === '') return { outcome: 'empty', text: '' };
  if (typeof value === 'string') return { outcome: 'success', text: value };

  return {
    outcome: isEmptyContainer(value) ? 'empty' : 'success',
    text: JSON.stringify(value),
  };
}

/** The end of a call that gave a value without secrets: a long one reaches the model wrapped, the whole one is stored. */
export function storedValueResult(
  callId: string,
  value: unknown,
  settings: SettingsValue<'tool_result_settings'>,
): Extract<ToolRunResult, { kind: 'done' }> {
  const { outcome, text } = valueResult(value);
  const stored = { value, text };
  return {
    kind: 'done',
    outcome,
    text: resultForModel(callId, stored, settings).text,
    stored,
  };
}
