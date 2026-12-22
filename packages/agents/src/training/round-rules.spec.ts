import { nextAttempt, type PastCandidate, pickPastTasks } from './round-rules';

// Catches: an attempt started over the limit, over the window's rest or on fewer tasks than its check needs.
describe('nextAttempt', () => {
  it.each([
    [
      'limit 3 reached -> the round ends',
      { usableTasks: 3, attempts: 3, remainingUsd: 9, lastAttemptUsd: 0.1 },
      { kind: 'end', reason: 'attempt_limit' },
    ],
    [
      'the first attempt cost $0.80, $0.60 left -> the round ends',
      { usableTasks: 3, attempts: 1, remainingUsd: 0.6, lastAttemptUsd: 0.8 },
      { kind: 'end', reason: 'budget' },
    ],
    [
      'the base replays cost $0.50, $0.40 left -> no first attempt',
      { usableTasks: 3, attempts: 0, remainingUsd: 0.4, lastAttemptUsd: null },
      { kind: 'end', reason: 'budget' },
    ],
    [
      'the rest equals the last spend -> the next attempt',
      { usableTasks: 3, attempts: 1, remainingUsd: 0.8, lastAttemptUsd: 0.8 },
      { kind: 'attempt' },
    ],
    [
      'enough left for the first attempt',
      { usableTasks: 3, attempts: 0, remainingUsd: 0.5, lastAttemptUsd: null },
      { kind: 'attempt' },
    ],
    [
      'two usable tasks of three -> no attempt, whatever is left',
      { usableTasks: 2, attempts: 0, remainingUsd: 9, lastAttemptUsd: null },
      { kind: 'end', reason: 'low_coverage' },
    ],
  ])('%s', (_, facts, expected) => {
    expect(
      nextAttempt({ ...facts, attemptLimit: 3, baseReplaysUsd: 0.5 }),
    ).toEqual(expected);
  });
});

const task = (
  id: string,
  change: Partial<PastCandidate> = {},
): PastCandidate => ({ id, failed: false, reAsks: 0, costUsd: 0.1, ...change });

// Catches: a failed, re-asked or most expensive task left out, a task of two groups taking two places, more tasks
//   than the places.
describe('pickPastTasks', () => {
  it.each([
    [
      'failed, re-asked and dearest among the old ones; five places',
      [
        task('n1'),
        task('n2'),
        task('n3'),
        task('n4'),
        task('failed', { failed: true }),
        task('reasked', { reAsks: 2 }),
        task('dear', { costUsd: 3 }),
      ],
      5,
      ['n1', 'n2', 'failed', 'reasked', 'dear'],
    ],
    [
      'one task failed and re-asked takes one place',
      [
        task('n1'),
        task('n2'),
        task('n3'),
        task('both', { failed: true, reAsks: 1 }),
        task('dear', { costUsd: 3 }),
      ],
      3,
      ['n1', 'both', 'dear'],
    ],
    [
      'three places',
      [task('n1'), task('n2'), task('n3'), task('n4'), task('n5')],
      3,
      ['n1', 'n2', 'n3'],
    ],
    ['fewer candidates than places', [task('n1')], 3, ['n1']],
  ])('%s', (_, candidates, slots, expected) => {
    expect(pickPastTasks(candidates, slots)).toEqual(expected);
  });
});
