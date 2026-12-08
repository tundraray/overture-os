import { pairVerdictOf, testVerdictOf, verdictOf } from './judge';

// design-training.md KD-4: the judge sees the pair in random order; its answer maps back to the versions.
// Catches: a verdict on the wrong side when the proposed report was shown second; `equal` turned into a side.
describe('verdictOf', () => {
  it.each([
    ['first', true, 'proposed_better'],
    ['first', false, 'base_better'],
    ['second', true, 'base_better'],
    ['second', false, 'proposed_better'],
    ['equal', true, 'equal'],
  ] as const)(
    'answer %s with the proposed first = %s -> %s',
    (better, proposedFirst, verdict) => {
      expect(verdictOf(better, proposedFirst)).toBe(verdict);
    },
  );
});

// judge-agent KD-2: the judge agent's JSON answer decides the test or the pair; anything else leaves it undecided.
// Catches: a malformed or out-of-set answer read as a verdict; a failed judge deciding a test.
describe('the judge agent answer', () => {
  it.each([
    ['{"verdict": "passed", "reason": "r"}', true, 'passed'],
    ['{"verdict": "failed", "reason": "r"}', true, 'failed'],
    ['{"verdict": "maybe", "reason": "r"}', true, 'unchecked'],
    ['not json', true, 'unchecked'],
    ['', false, 'unchecked'],
  ] as const)('test: %s (completed %s) -> %s', (report, completed, verdict) => {
    expect(testVerdictOf({ completed, report }, null).verdict).toBe(verdict);
  });

  it.each([
    ['{"verdict": "first", "reason": "r"}', 'proposed_better'],
    ['{"verdict": "equal", "reason": "r"}', 'equal'],
    ['{"verdict": "passed", "reason": "r"}', 'not_compared'],
  ] as const)('pair: %s -> %s', (report, verdict) => {
    expect(pairVerdictOf({ completed: true, report }, null, true).verdict).toBe(
      verdict,
    );
  });
});
