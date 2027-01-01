import { judgeBrief, shownOrder } from './judge';

const PAST = {
  kind: 'past',
  task: 'Count the errors',
  original: 'Old report',
  reAsks: [],
} as const;

// Catches: the answers shown in another order than given; the version or its cost named in the judge's task.
it('shows the answers in the order given and nothing of the versions', () => {
  const brief = judgeBrief(
    PAST,
    ['It counts all errors'],
    [
      { answer: 'OMEGA', calls: '[]' },
      { answer: 'ALPHA', calls: '[]' },
    ],
  );

  const answers = brief.matchAll(
    /<data\b[^>]*\bsource="answer (\d+)"[^>]*>\s*([^<]+?)\s*<\/data>/g,
  );

  expect(Array.from(answers, ([, number, text]) => [number, text])).toEqual([
    ['1', 'OMEGA'],
    ['2', 'ALPHA'],
  ]);

  expect(brief).not.toMatch(/version|hypothesis|cost|attempt|base/i);
});

// Catches: one version always read first, which a judge favours.
it('each version goes first on one task in turn', () => {
  expect([0, 1, 2].map((task) => shownOrder(task, 3))).toEqual([
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ]);
});
