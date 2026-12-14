import { pairBrief } from './judge';

const PAST = { task: 'Count the errors', original: 'Old report', reAsks: [] };
const BASE = { answer: 'ALPHA', calls: '[]' };
const ATTEMPT = { answer: 'OMEGA', calls: '[]' };

// The judge assesses a pair blind: the two answers in the order fixed by the past task, nothing about the versions.
// Catches: the attempt's answer shown in the wrong place for its order; the version, its cost or its hypothesis
//   named in the judge's task.
describe('pairBrief', () => {
  it.each([
    [true, 'OMEGA'],
    [false, 'ALPHA'],
  ] as const)('attempt first = %s -> run 1 is %s', (attemptFirst, first) => {
    const brief = pairBrief(PAST, BASE, ATTEMPT, attemptFirst);
    expect(brief.indexOf(first)).toBeLessThan(brief.indexOf('answer of run 2'));
    expect(brief).not.toMatch(/version|hypothesis|cost|attempt|base/i);
  });
});
