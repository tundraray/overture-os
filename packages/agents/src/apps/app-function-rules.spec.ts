import type { FailReason, RunOutcome } from '@overture-os/code-runner';
import { appFunctionAnswer, appRunLimits } from './app-function-rules';

function returned(value: string | null): RunOutcome {
  return { status: 'returned', value, output: '' };
}

function failed(reason: FailReason, text: string | null = null): RunOutcome {
  return { status: 'failed', reason, text, line: null, output: '' };
}

const REFUSED = { reason: 'no_access', tool: 'mcp__logs__search' } as const;

// The answer of an app function's route: each executor reason keeps or folds into the reason the web tells apart,
// a crash after a refused MCP call answers as that call, a function that handled the refusal answers its value.
describe('a function run ends in the answer of its route', () => {
  it.each([
    [
      'a returned value',
      returned('{"api":3}'),
      null,
      { kind: 'value', value: { api: 3 } },
    ],
    ['nothing returned', returned(null), null, { kind: 'value', value: null }],
    [
      'timeout',
      failed('timeout'),
      null,
      { kind: 'failed', reason: 'timeout', text: null },
    ],
    [
      'memory',
      failed('memory'),
      null,
      { kind: 'failed', reason: 'memory', text: null },
    ],
    [
      'syntax',
      failed('syntax', 'unexpected token'),
      null,
      { kind: 'failed', reason: 'syntax', text: 'unexpected token' },
    ],
    [
      'exception',
      failed('exception', 'boom'),
      null,
      { kind: 'failed', reason: 'exception', text: 'boom' },
    ],
    [
      'result not JSON',
      failed('result_not_json'),
      null,
      { kind: 'failed', reason: 'result_not_json', text: null },
    ],
    [
      'result too large',
      failed('result_too_large'),
      null,
      { kind: 'failed', reason: 'memory', text: null },
    ],
    [
      'protocol',
      failed('protocol'),
      null,
      { kind: 'failed', reason: 'crashed', text: null },
    ],
    [
      'handler failed',
      failed('handler_failed'),
      null,
      { kind: 'failed', reason: 'crashed', text: null },
    ],
    [
      'a result the executor sent as not JSON',
      returned('{oops'),
      null,
      { kind: 'failed', reason: 'crashed', text: null },
    ],
    ['aborted', failed('aborted'), null, { kind: 'aborted' }],
    [
      'an exception after a refused MCP call',
      failed('exception', 'refused'),
      REFUSED,
      { kind: 'refused', reason: 'no_access', tool: 'mcp__logs__search' },
    ],
    [
      'a value after a handled refusal',
      returned('0'),
      REFUSED,
      { kind: 'value', value: 0 },
    ],
  ] as const)('%s', (_, outcome, refusal, expected) => {
    expect(appFunctionAnswer(outcome, refusal)).toEqual(expected);
  });
});

// An app's run keeps the time and memory of the sandbox settings, and every byte budget equals its memory limit,
// not the budgets of `run_code`.
describe("an app function's run limits", () => {
  it('takes time and memory from the settings and sets every byte budget to the memory limit', () => {
    expect(appRunLimits({ timeoutMs: 30_000, memoryMb: 512 })).toEqual({
      timeoutMs: 30_000,
      memoryMb: 512,
      resultMaxBytes: 536_870_912,
      frameMaxBytes: 536_870_912,
      runFramesMaxBytes: 536_870_912,
      callArgsMaxBytes: 536_870_912,
      runArgsMaxBytes: 536_870_912,
      runDataMaxBytes: 536_870_912,
    });
  });
});
