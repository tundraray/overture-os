import { pairBrief } from './judge';

const PAST = { task: 'Count the errors', original: 'Old report', reAsks: [] };
const BASE = { answer: 'ALPHA', calls: '[]' };
const ATTEMPT = { answer: 'OMEGA', calls: '[]' };

// The judge assesses a pair blind: the two answers in the order fixed by the past task, nothing about the versions.
// Catches: the attempt's answer shown in the wrong place for its order; the version, its cost or its hypothesis
//   named in the judge's task.
describe('pairBrief', () => {
  it.each([
    [true, ['OMEGA', 'ALPHA']],
    [false, ['ALPHA', 'OMEGA']],
  ] as const)(
    'keeps both answers in order with attempt first = %s',
    (attemptFirst, [first, second]) => {
      const brief = pairBrief(PAST, BASE, ATTEMPT, attemptFirst);

      const answers = brief.matchAll(
        /<data\b[^>]*\bsource="answer of run (\d+)"[^>]*>\s*([^<]+?)\s*<\/data>/g,
      );

      expect(Array.from(answers, ([, run, text]) => [run, text])).toEqual([
        ['1', first],
        ['2', second],
      ]);

      expect(brief).not.toMatch(/version|hypothesis|cost|attempt|base/i);
    },
  );
});
