import type { SessionTaskStatus } from '@overture-os/contracts';
import type { SessionTask, SessionTasksWrite } from '@overture-os/db';

/** The review of past runs: the model's, and part of the first attempt's proposal. */
export const REVIEW_TASK = 3;

/** The subject of the round's summary task, the last of the pool. */
const SUMMARY_SUBJECT = 'Sum up the round';

/** The end of an attempt's proposal subject: it marks the model's task. */
const PROPOSAL_SUBJECT = ' propose a version';

const POOL: readonly (readonly [subject: string, description: string])[] = [
  [
    'Choose past tasks',
    'The platform chose past tasks of the agent for this round: the newest failed one, the newest one the user asked again after, the most expensive one and the newest of the rest.',
  ],
  [
    'Replay the base',
    'The platform replays the chosen tasks on the base version and counts the numbers of each replay.',
  ],
  [
    'Review past runs',
    'Read the past tasks of the agent, the base replays, its memory and its definition; work out with code where the runs went wrong or spent too much. Write the findings in the conversation.',
  ],
  [
    SUMMARY_SUBJECT,
    "The platform sums the round up: the attempts' outcomes and the recommendations.",
  ],
];

/**
 * The trainer's pool as the start and each new round write it into its conversation's task list: four tasks ordered
 * by their numbers, the first completed by the start itself; the summary stays last as attempts are added.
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

/** The prefix of the subjects of attempt `number`'s two tasks: they are found by it. */
function attemptPrefix(number: number): string {
  return `Attempt ${number}:`;
}

/**
 * The two tasks an attempt adds to a training's pool after its last task: its proposal, the model's, in progress, and
 * its replay and assessment, the code's.
 */
export function attemptTasks(attempt: number, after: number): SessionTask[] {
  return [
    {
      number: after + 1,
      subject: `${attemptPrefix(attempt)}${PROPOSAL_SUBJECT}`,
      description:
        'Propose a version of the agent with your hypothesis by propose_version, or mark this task completed without a version when nothing is worth trying.',
      progressLabel: null,
      status: 'in_progress',
    },
    {
      number: after + 2,
      subject: `${attemptPrefix(attempt)} replay and assess`,
      description:
        "The platform replays the round's tasks on the attempt's version, the judge assesses each pair and the platform checks the attempt.",
      progressLabel: null,
      status: 'pending',
    },
  ];
}

/** The numbers of attempt `attempt`'s two tasks in the pool. */
export function attemptTaskNumbers(
  pool: readonly SessionTask[],
  attempt: number,
): number[] {
  return pool
    .filter((task) => task.subject.startsWith(`${attemptPrefix(attempt)} `))
    .map((task) => task.number);
}

/** The number after the pool's last task but the summary: where the next attempt's tasks go. */
export function lastPhase(pool: readonly SessionTask[]): number {
  return Math.max(
    ...pool
      .filter((task) => task.subject !== SUMMARY_SUBJECT)
      .map((task) => task.number),
  );
}

/** A task of a training's pool the model moves: the review of past runs and each attempt's proposal; code moves the rest. */
export function isModelTask(
  task: Pick<SessionTask, 'number' | 'subject'>,
): boolean {
  return task.number === REVIEW_TASK || task.subject.endsWith(PROPOSAL_SUBJECT);
}

/** A pool task's number with its new status. */
export type PoolStatus = readonly [number, SessionTaskStatus];

/**
 * The pool's write: the listed tasks with new statuses, the added tasks, the deleted ones; the summary task moves to
 * right after the last of the others, so the numbers stay consecutive; the last number is the highest left.
 */
export function poolWrite(
  pool: readonly SessionTask[],
  change: {
    readonly statuses?: readonly PoolStatus[];
    readonly added?: readonly SessionTask[];
    readonly deleted?: readonly number[];
  },
): SessionTasksWrite {
  const added = change.added ?? [];
  // A later status of the same task wins.
  const statuses = new Map(change.statuses ?? []);
  const kept = pool.filter((task) => !change.deleted?.includes(task.number));
  const summary = kept.find((task) => task.subject === SUMMARY_SUBJECT);
  const others = [...kept.filter((task) => task !== summary), ...added];
  const summaryAt = Math.max(...others.map((task) => task.number)) + 1;
  const moved = summary !== undefined && summary.number !== summaryAt;
  const written = kept.flatMap((task) => {
    const status = statuses.get(task.number) ?? task.status;
    if (task === summary)
      return moved || status !== task.status
        ? [{ ...task, number: summaryAt, status }]
        : [];
    return status === task.status ? [] : [{ ...task, status }];
  });
  const deleted = [
    ...(change.deleted ?? []),
    ...(summary !== undefined && moved ? [summary.number] : []),
  ];
  return {
    // Deletions go first, so an added task may take the summary's old number.
    written: [...written, ...added],
    deleted,
    lastNumber: summary === undefined ? summaryAt - 1 : summaryAt,
  };
}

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
