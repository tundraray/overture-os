import type { SessionTaskStatus } from '@overture-os/contracts';
import type { SessionTask, SessionTasksWrite } from '@overture-os/db';

/** The tasks of the pool that code moves; the model works only on the others (design-training.md, "The trainer's task pool"). */
export const CODE_TASKS: readonly number[] = [1, 5, 6];

const POOL: readonly (readonly [subject: string, description: string])[] = [
  [
    'Choose past tasks',
    'The platform chose up to five past tasks of the agent to compare.',
  ],
  [
    'Review past runs',
    'Read the past tasks of the agent, its memory and its definition; work out with code where the runs went wrong or spent too much. Write the findings in the conversation.',
  ],
  [
    'Check the guesses and scripts with code',
    'Check the findings with code and trial runs of the scripts; keep only the confirmed ones.',
  ],
  [
    'Propose a new version',
    'Propose one new version: prompts, scripts and the turn limit with an explanation of each change. If there is nothing to improve, say so, with the reason, in the answer that marks this task completed.',
  ],
  [
    'Replay and compare past tasks',
    'The platform replays the chosen tasks on the base and on the new version and compares the answers.',
  ],
  ['Sum up', 'The platform sums up the training.'],
];

/**
 * The trainer's pool as the start writes it into its conversation's task list: six tasks ordered by their
 * numbers, the first completed by the start itself (AC-28.1).
 */
export const POOL_TASKS: readonly SessionTask[] = POOL.map(
  ([subject, description], index) => ({
    number: index + 1,
    subject,
    description,
    progressLabel: null,
    status: index === 0 ? 'completed' : 'pending',
  }),
);

/** The pool of a test run (design-trainer-dialog.md, KD-7; UXRD MC-5): four tasks ordered by their numbers, the first in progress. */
export const TEST_RUN_POOL_TASKS: readonly SessionTask[] = (
  [
    [
      'Create the agent',
      'Find a similar agent, or agree a plan with the user and create the agent exactly by it.',
    ],
    [
      'Test the first version',
      "The platform runs the plan's tests on the first version and grades the answers.",
    ],
    [
      'Fix and test again',
      'Fix the agent by the mistakes of the first round; the platform tests the new version.',
    ],
    ['Sum up', 'The platform sums up the test.'],
  ] as const
).map(([subject, description], index) => ({
  number: index + 1,
  subject,
  description,
  progressLabel: null,
  status: index === 0 ? 'in_progress' : 'pending',
}));

/** The tasks of a test run code moves — the pool's 1, 2 and 4 and every task a requested round adds — and the one that keeps the model's turn open. */
export const TEST_RUN_FIXED_TASKS: readonly number[] = [1, 2, 4];
export const TEST_RUN_MODEL_TASKS: readonly number[] = [3];

/** The pool's fix task: the model's, then code's. */
export const FIX_TASK = 3;

/** The subject of the task requested round `round` adds to the pool (KD-7); its presence marks the round requested. */
export function requestedRoundSubject(round: number): string {
  return `Fix ${round - 1}: fix and test`;
}

/**
 * The test run's pool tasks with new statuses and, where given, a new description, and the task of a requested
 * round with the last number it makes; the other tasks stay.
 */
export function testRunPoolWrite(
  changes: readonly (readonly [
    number: number,
    status: SessionTaskStatus,
    description?: string,
  ])[],
  /** The task requested round `round` adds to the pool, under the number it gets (KD-7). */
  requested?: {
    readonly number: number;
    readonly round: number;
    readonly status: SessionTaskStatus;
  },
): SessionTasksWrite {
  return {
    written: [
      ...changes.map(([number, status, description]) => {
        const task = TEST_RUN_POOL_TASKS[number - 1]!;
        return {
          ...task,
          status,
          description: description ?? task.description,
        };
      }),
      ...(requested === undefined
        ? []
        : [
            {
              number: requested.number,
              subject: requestedRoundSubject(requested.round),
              description:
                "The platform tests the version fixed at the user's request.",
              progressLabel: null,
              status: requested.status,
            },
          ]),
    ],
    deleted: [],
    lastNumber: requested?.number ?? TEST_RUN_POOL_TASKS.length,
  };
}
