import type { TestVerdict } from '@overture-os/contracts';

import { fixSkipped } from './test-run-rules';

const test = (...verdicts: TestVerdict[]) => ({
  task: 'task',
  expected: 'expected',
  rounds: verdicts.map((verdict) => ({
    runId: null,
    verdict,
    reason: null,
    judgeRunId: null,
    assessment: null,
  })),
});

// Catches: a fix that was not needed read as done once the user asks for a change; a fix the trainer made or has still
// to make read as skipped.
describe('fixSkipped', () => {
  it.each([
    ['round 1 is not judged', [test()], 0, false, null],
    ['round 1 passed', [test('passed')], 0, true, 'not_needed'],
    [
      'round 1 passed, then a fix the user asked for',
      [test('passed', 'passed')],
      1,
      true,
      'not_needed',
    ],
    ['round 1 failed, the fix is open', [test('failed')], 0, false, null],
    [
      'round 1 failed, closed without a version',
      [test('failed')],
      0,
      true,
      'nothing_to_fix',
    ],
    ['round 1 failed and was fixed', [test('failed', 'passed')], 1, true, null],
  ] as const)('%s', (_name, tests, proposed, fixClosed, expected) => {
    expect(fixSkipped({ tests, proposed, fixClosed })).toBe(expected);
  });
});
