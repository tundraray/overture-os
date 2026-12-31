import { describe, expect, it } from 'vitest';

import { testTranslator } from '../../test-support';

import { failureMessage, isFixable } from './app-fix';
import type { CallFailure, FailureCause } from './call-outcome';

const cause = (name: FailureCause): CallFailure => ({
  kind: 'error',
  reason: { cause: name },
});

// «Fix in chat» at a failure no change of the app fixes promises what will not happen; missing at one it fixes, the
// owner has to retell the error.
describe('isFixable', () => {
  it.each<[string, CallFailure, boolean]>([
    [
      'the time limit',
      { kind: 'limit', reason: 'timeout', timeoutSeconds: 10 },
      true,
    ],
    [
      'the memory limit',
      { kind: 'limit', reason: 'memory', timeoutSeconds: 10 },
      true,
    ],
    [
      'a tool that changes data',
      { kind: 'refused', reason: 'not_read_only', tool: 'create_note' },
      true,
    ],
    [
      'no right to the tool',
      { kind: 'refused', reason: 'no_access', tool: 'search_logs' },
      false,
    ],
    [
      "a function's or a tool's own text",
      { kind: 'error', reason: { text: 'x is undefined' } },
      true,
    ],
    ['a missing function', cause('function_not_found'), true],
    ['a function that failed without a text', cause('function_failed'), true],
    ['a tool that failed without a text', cause('tool_failed'), true],
    ['invalid arguments', cause('invalid_call'), true],
    ['a broken sandbox', cause('crashed'), false],
    ['a server that did not answer', cause('server_down'), false],
    ['no account on the server', cause('server_account'), false],
    ['no network', cause('network'), false],
    ['a record that is gone', cause('record_gone'), false],
    ['an unknown answer', cause('other'), false],
  ])('%s', (_name, failure, expected) => {
    expect(isFixable(failure)).toBe(expected);
  });
});

// The error's text is an outside system's: a line out of the quote would read as the owner's own words.
describe('failureMessage', () => {
  const message = (failure: CallFailure) =>
    failureMessage(testTranslator('apps'), 'Errors', {
      ...failure,
      statement: 'errors',
      call: 'mcp__logs__search_logs',
    });

  const HEAD =
    'Fix the app “Errors”.\n\nPlace: program statement errors, call mcp__logs__search_logs.\nError:\n';

  it.each<[string, CallFailure, string]>([
    [
      'every line of the text is quoted, markup and braces as they are',
      {
        kind: 'error',
        reason: { text: 'first {name}\n\n<b>second</b>\rthird' },
      },
      '> first {name}\n> \n> <b>second</b>\n> third',
    ],
    [
      'a long text is cut before it is quoted',
      { kind: 'error', reason: { text: `a\n${'b'.repeat(1200)}` } },
      `> a\n> ${'b'.repeat(998)}…`,
    ],
    [
      'a tool that changes data is named',
      { kind: 'refused', reason: 'not_read_only', tool: 'create_note' },
      "> The block calls “create_note”, which changes data — such calls don't run.",
    ],
  ])('%s', (_name, failure, error) => {
    expect(message(failure)).toBe(`${HEAD}${error}`);
  });
});
