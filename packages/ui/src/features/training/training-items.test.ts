import { describe, expect, it } from 'vitest';

import type { Assessment, CheckView, Comparison } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import {
  criterionAnswer,
  itemsOf,
  shownItem,
  taskBreaks,
  type ChosenItem,
} from './training-items';

function comparison(version: number): Comparison {
  return {
    version,
    tasks: 1,
    criteriaTotal: 1,
    unverified: { base: null, version: 0 },
    rows: [],
  };
}

function check(
  number: number,
  versions: number[],
  overrides: Partial<CheckView> = {},
): CheckView {
  return {
    id: fixtureId(number),
    number,
    status: 'completed',
    versions,
    compareWith: null,
    progress: { runsEnded: 1, runs: 1, tasksAssessed: 1, tasks: 1 },
    tasksChanged: false,
    tasks: [],
    comparisons: versions.map(comparison),
    ...overrides,
  };
}

const placesOf = (checks: CheckView[]) =>
  itemsOf(checks).map((item) => [item.check.number, item.comparison.version]);

describe('the versions of a training', () => {
  // Catches: a stopped or failed check shown as a result of its versions.
  it.each(['running', 'stopped', 'failed'] as const)(
    'a %s check gives no result',
    (status) => {
      expect(placesOf([check(1, [2]), check(2, [3], { status })])).toEqual([
        [1, 2],
      ]);
    },
  );

  // Catches: the tab opening on an old version, or losing the reader's choice.
  it.each<[string, ChosenItem, number]>([
    ['nothing is chosen', null, 4],
    ['an earlier version is chosen', { checkId: fixtureId(1), version: 2 }, 2],
    ['the choice is gone', { checkId: fixtureId(9), version: 2 }, 4],
  ])('shows the version to read when %s', (_, chosen, version) => {
    const items = itemsOf([check(1, [2, 3]), check(2, [4])]);

    expect(shownItem(items, chosen)?.comparison.version).toBe(version);
  });

  // Catches: results on different tasks drawn as one line of progress.
  it.each<[string, CheckView[], number[]]>([
    ['the same tasks', [check(1, [2]), check(2, [3])], []],
    [
      'new tasks',
      [check(1, [2, 3]), check(2, [4], { tasksChanged: true })],
      [2],
    ],
    [
      'new tasks first run by a stopped check',
      [
        check(1, [2]),
        check(2, [3], { status: 'stopped', tasksChanged: true }),
        check(3, [3]),
      ],
      [1],
    ],
  ])('breaks the line on %s', (_, checks, breaks) => {
    expect(taskBreaks(itemsOf(checks), checks)).toEqual(breaks);
  });
});

describe('criterionAnswer', () => {
  // Catches: a run without an answer counted as met or unchecked, a failed assessment counted as not met.
  it.each<[string, Assessment | null, ReturnType<typeof criterionAnswer>]>([
    ['not assessed yet', null, null],
    [
      'no answer',
      { kind: 'no_answer', reason: 'The run failed.' },
      { answer: 'not_met', reason: null },
    ],
    [
      'a failed assessment',
      { kind: 'failed', reason: 'The judge failed.' },
      { answer: 'unverifiable', reason: null },
    ],
    [
      'an assessed answer',
      {
        kind: 'assessed',
        criteria: [{ answer: 'met', reason: 'Dated.' }],
        critical: [],
        scores: {},
      },
      { answer: 'met', reason: 'Dated.' },
    ],
  ])('of %s', (_, assessment, expected) => {
    expect(criterionAnswer(assessment, 0)).toEqual(expected);
  });
});
