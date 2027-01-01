import { http, HttpResponse } from 'msw';

import {
  ConversationTrainingSchema,
  TrainingViewSchema,
  type Assessment,
  type CheckSummary,
  type CheckView,
  type Comparison,
  type ComparisonRow,
  type ConversationTraining,
  type CriterionAnswer,
  type RunNumbers,
  type TestVerdict,
  type TrainingView,
} from '@overture-os/contracts';
import {
  deepAgentContent,
  FIXTURE_TIME,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

export const AGENT = fixtureId(7);
export const TRAINING = fixtureId(31);
export const TEST_RUN = fixtureId(32);

const HAIKU = 'anthropic/claude-haiku-4-5';
const SONNET = 'anthropic/claude-sonnet-4-5';

type Version = TrainingView['versions'][number];
type Task = CheckView['tasks'][number];
type Answer = Task['answers'][number];

const PROMPT =
  'Find the causes of the errors. Read the logs service by service.';

const BASE_TEXTS: Version['texts'] = {
  model: SONNET,
  servers: ['logs'],
  prompt: PROMPT,
  subagents: [
    {
      name: 'Analyst',
      prompt: 'Find the causes of the errors.',
      model: SONNET,
      servers: ['logs'],
    },
  ],
  scripts: [],
  procedures: [],
  skills: [],
};

const PROPOSED_TEXTS: Version['texts'] = {
  ...BASE_TEXTS,
  model: HAIKU,
  servers: ['logs', 'metrics'],
  prompt:
    'Find the causes of the errors. Collect the logs of every service with one script, then read them.',
  scripts: [
    {
      name: 'collect_payment_context',
      description: 'Call it first: the logs of the payment services at once.',
      inputFields: [],
      outputFields: null,
      code: 'return await logs.search({ service: "billing" });',
      class: 'read',
      owner: null,
    },
  ],
  skills: [
    {
      recordId: fixtureId(61),
      name: 'Payment log review',
      version: 1,
      draft: 'new',
      content: {
        text: 'Start from the gateway timeouts, then look at the queue.',
        parts: [],
        scripts: [],
      },
    },
  ],
};

const CHEAPER: Version['texts'] = {
  ...PROPOSED_TEXTS,
  prompt: `${PROPOSED_TEXTS.prompt} Stop at the first confirmed cause.`,
};

const HYPOTHESIS: NonNullable<Version['hypothesis']> = {
  observation: 'In 2 tasks of 3 the agent asked for the same logs three times.',
  change: 'The logs are collected by one script.',
  expectedEffect: 'The same answers for 20% less.',
  risk: 'The script does not know new services.',
};

const version = (
  number: number,
  texts: Version['texts'],
  hypothesis: Version['hypothesis'] = HYPOTHESIS,
): Version => ({ number, texts, hypothesis, activatedAt: null });

const numbers = (costUsd: number, toolCalls: number): RunNumbers => ({
  ending: 'completed',
  durationMs: toolCalls * 9000,
  steps: toolCalls + 4,
  modelCalls: toolCalls + 6,
  toolCalls,
  toolResultChars: toolCalls * 2600,
  subagents: 1,
  depth: 1,
  inputTokens: toolCalls * 4200,
  outputTokens: toolCalls * 510,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
});

const REASONS: Record<CriterionAnswer, string> = {
  met: 'The answer says it directly.',
  not_met: 'The answer names the day, not the time.',
  unverifiable: 'The logs of that night are gone.',
};

/** An assessed answer with one verdict per criterion. */
const assessed = (
  answers: CriterionAnswer[],
  critical: string[] = [],
): Assessment => ({
  kind: 'assessed',
  criteria: answers.map((answer) => ({ answer, reason: REASONS[answer] })),
  critical,
  scores: {
    correctness: answers.includes('not_met') ? 2 : 4,
    completeness: 3,
    goal_fit: 4,
    grounding: critical.length > 0 ? 1 : 3,
  },
});

const answer = (
  versionNumber: number,
  assessment: Assessment | null,
  overrides: Partial<Answer> = {},
): Answer => ({
  version: versionNumber,
  conversationId: fixtureId(100 + versionNumber),
  numbers: numbers(0.3 - versionNumber * 0.02, 20 - versionNumber),
  assessment,
  verdict: null,
  ...overrides,
});

const TASKS = [
  {
    text: 'Why have payments been failing since 14:00?',
    criteria: [
      'Names the failed gateway',
      'Gives the time the failure began',
      'Says how many orders were affected',
    ],
  },
  {
    text: 'What slowed the checkout down on Friday night?',
    criteria: ['Points to the slow database query', 'Gives its duration'],
  },
  {
    text: 'Which service returned the most errors this week?',
    criteria: ['Names the service', 'Gives the number of its errors'],
  },
];

const task = (
  index: number,
  answers: Answer[],
  overrides: Partial<Task> = {},
): Task => ({ ...TASKS[index]!, excluded: null, answers, ...overrides });

const row = (
  key: ComparisonRow['key'],
  base: number | null,
  value: number,
  change: ComparisonRow['change'] = null,
): ComparisonRow => ({
  key,
  base,
  version: value,
  difference: base === null ? null : value - base,
  change,
});

const LATER: ComparisonRow[] = [
  row('criteria', 5, 7, 'gain'),
  row('critical', 1, 0, 'gain'),
  row('costUsd', 0.72, 0.42, 'gain'),
  row('durationMs', 171_000, 126_000, 'gain'),
  row('modelCalls', 24, 20, 'gain'),
  row('toolCalls', 19, 14, 'gain'),
  row('inputTokens', 79_800, 58_800, 'gain'),
  row('outputTokens', 9690, 9690),
  row('toolResultChars', 49_400, 36_400, 'gain'),
  row('errors', 0, 2, 'loss'),
  row('correctness', 2.7, 4, 'gain'),
  row('completeness', 3, 3),
  row('goal_fit', 3.7, 3.3, 'loss'),
  row('grounding', 2.3, 3, 'gain'),
];

const comparison = (
  versionNumber: number,
  overrides: Partial<Comparison> = {},
): Comparison => ({
  version: versionNumber,
  tasks: 3,
  criteriaTotal: 7,
  unverified: { base: 0, version: 0 },
  rows: LATER,
  ...overrides,
});

/** The first check: version 4 against version 3. */
const firstCheck: CheckView = {
  id: fixtureId(71),
  number: 1,
  status: 'completed',
  versions: [4],
  compareWith: 3,
  progress: { runsEnded: 6, runs: 6, tasksAssessed: 3, tasks: 3 },
  tasksChanged: false,
  tasks: [
    task(0, [
      answer(4, assessed(['met', 'not_met', 'met'])),
      answer(
        3,
        assessed(['met', 'not_met', 'not_met'], ['it named a wrong order']),
      ),
    ]),
    task(1, [
      answer(4, assessed(['met', 'unverifiable'])),
      answer(3, { kind: 'no_answer', reason: 'The run failed.' }),
    ]),
    task(2, [
      answer(4, assessed(['met', 'met'])),
      answer(3, assessed(['met', 'met'])),
    ]),
  ],
  comparisons: [
    comparison(4, {
      unverified: { base: 0, version: 1 },
      rows: [
        row('criteria', 3, 5, 'gain'),
        row('critical', 1, 0, 'gain'),
        row('costUsd', 0.72, 0.66, 'gain'),
        row('durationMs', 153_000, 171_000, 'loss'),
        row('toolCalls', 17, 19, 'loss'),
        row('correctness', 2, 2.7, 'gain'),
      ],
    }),
  ],
};

/** The second: versions 5 and 6 on other tasks, one of them out. */
const secondCheck: CheckView = {
  ...firstCheck,
  id: fixtureId(72),
  number: 2,
  versions: [5, 6],
  progress: { runsEnded: 6, runs: 6, tasksAssessed: 2, tasks: 2 },
  tasksChanged: true,
  tasks: [
    task(0, [
      answer(5, assessed(['met', 'not_met', 'met'])),
      answer(6, assessed(['met', 'met', 'met'])),
      answer(3, assessed(['met', 'not_met', 'met'])),
    ]),
    task(1, [], {
      excluded: 'Version 3 could not start: the page no longer exists.',
    }),
    task(
      2,
      [
        answer(5, {
          kind: 'failed',
          reason: 'The judge gave no valid answer.',
        }),
        answer(6, assessed(['met', 'met'])),
        answer(3, assessed(['not_met', 'met'], ['it made up a service'])),
      ],
      { text: null },
    ),
  ],
  comparisons: [
    comparison(5, {
      tasks: 2,
      criteriaTotal: 5,
      unverified: { base: 0, version: 2 },
      rows: [
        row('criteria', 3, 2, 'loss'),
        row('costUsd', 0.48, 0.4, 'gain'),
        row('durationMs', 153_000, 135_000, 'gain'),
        row('toolCalls', 17, 15, 'gain'),
        row('correctness', 2, 2),
      ],
    }),
    comparison(6, {
      tasks: 2,
      criteriaTotal: 5,
      rows: [row('criteria', 3, 5, 'gain'), ...LATER.slice(1)],
    }),
  ],
};

/** The third, half done: version 7 on the same tasks. */
const runningCheck: CheckView = {
  ...secondCheck,
  id: fixtureId(73),
  number: 3,
  status: 'running',
  versions: [7],
  progress: { runsEnded: 3, runs: 4, tasksAssessed: 1, tasks: 2 },
  tasksChanged: false,
  tasks: [
    task(0, [
      answer(7, assessed(['met', 'met', 'met'])),
      answer(3, assessed(['met', 'not_met', 'met'])),
    ]),
    task(1, [], {
      excluded: 'Version 3 could not start: the page no longer exists.',
    }),
    task(2, [answer(7, null, { numbers: null }), answer(3, null)]),
  ],
  comparisons: [],
};

/** A training with its versions and checks; the last version is the best. */
export const trainingView = (
  overrides: Partial<TrainingView> = {},
): TrainingView =>
  TrainingViewSchema.parse({
    id: TRAINING,
    startedAt: FIXTURE_TIME,
    status: 'completed',
    failureReason: null,
    spentUsd: 1.62,
    goal: 'Make the review of an incident cheaper',
    description: null,
    agent: {
      id: AGENT,
      name: 'Log review',
      description: 'Looks for the causes of errors in the logs',
      deleted: false,
      content: deepAgentContent(),
    },
    activeVersion: 3,
    versions: [
      version(3, BASE_TEXTS, null),
      version(4, { ...BASE_TEXTS, prompt: PROPOSED_TEXTS.prompt }),
      version(5, PROPOSED_TEXTS),
      version(6, CHEAPER),
      version(7, { ...CHEAPER, servers: ['logs'] }),
    ],
    checks: [firstCheck, secondCheck],
    ...overrides,
  });

/** A check goes on while the results of the earlier ones stand. */
export const runningTraining = () =>
  trainingView({
    status: 'running',
    checks: [firstCheck, secondCheck, runningCheck],
  });

/** The first check goes on, so there is nothing to compare yet. */
export const firstRunningTraining = () =>
  trainingView({
    status: 'running',
    checks: [{ ...runningCheck, number: 1 }],
  });

/** The last check was stopped with the training. */
export const stoppedTraining = () =>
  trainingView({
    status: 'stopped',
    checks: [firstCheck, { ...runningCheck, number: 2, status: 'stopped' }],
  });

const verdict = (
  versionNumber: number,
  given: TestVerdict,
  assessment: Assessment,
): Answer => answer(versionNumber, assessment, { verdict: given });

const testCheck: CheckView = {
  ...firstCheck,
  versions: [1],
  compareWith: null,
  progress: { runsEnded: 3, runs: 3, tasksAssessed: 3, tasks: 3 },
  tasks: [
    task(0, [verdict(1, 'failed', assessed(['met', 'not_met', 'met']))]),
    task(1, [verdict(1, 'passed', assessed(['met', 'met']))]),
    task(2, [verdict(1, 'unchecked', assessed(['met', 'unverifiable']))]),
  ],
  comparisons: [
    comparison(1, {
      unverified: { base: null, version: 1 },
      rows: [
        row('criteria', null, 5),
        row('costUsd', null, 0.84),
        row('durationMs', null, 171_000),
        row('toolCalls', null, 19),
        row('correctness', null, 3.3),
      ],
    }),
  ],
};

/** The second check of a test run: version 2 against version 1. */
const fixedCheck: CheckView = {
  ...testCheck,
  id: fixtureId(75),
  number: 2,
  versions: [2],
  compareWith: 1,
  progress: { runsEnded: 6, runs: 6, tasksAssessed: 3, tasks: 3 },
  tasks: testCheck.tasks.map((tested, index) => ({
    ...tested,
    answers: [
      verdict(2, 'passed', assessed(tested.criteria.map(() => 'met'))),
      ...testCheck.tasks[index]!.answers,
    ],
  })),
  comparisons: [comparison(2)],
};

export const testRunView = (
  overrides: Partial<TrainingView> = {},
): TrainingView =>
  trainingView({
    id: TEST_RUN,
    goal: null,
    description: 'An agent that finds the causes of errors in the logs',
    spentUsd: 0.86,
    activeVersion: 1,
    versions: [version(1, BASE_TEXTS, null), version(2, PROPOSED_TEXTS)],
    checks: [testCheck, fixedCheck],
    ...overrides,
  });

export const firstTestCheck = () => testRunView({ checks: [testCheck] });

export const trainingHandler = (view: TrainingView) =>
  http.get('/api/trainings/:trainingId', () => HttpResponse.json(view));

/** The record of the agent a test run created, as GET /api/library lists it. */
export const agentRecord = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({ id: AGENT, kind: 'deep_agent', name: 'Log review' }),
  ]),
);

/** A check as the cards of the feed read it, started by the call `callId`. */
export const checkSummary = (
  callId: string,
  overrides: Partial<CheckSummary> = {},
): CheckSummary => ({
  callId,
  id: fixtureId(71),
  number: 1,
  status: 'completed',
  versions: [4, 5],
  compareWith: 3,
  progress: { runsEnded: 15, runs: 15, tasksAssessed: 5, tasks: 5 },
  results: [],
  ...overrides,
});

/** The training of a conversation: its own one, unless told otherwise. */
export const conversationTraining = (
  overrides: Partial<NonNullable<ConversationTraining>> = {},
): NonNullable<ConversationTraining> =>
  ConversationTrainingSchema.unwrap().parse({
    agentId: AGENT,
    trainingId: TRAINING,
    isRoot: true,
    testRun: false,
    status: 'completed',
    checks: [checkSummary('c1')],
    closedReason: null,
    agentName: 'Log review',
    ...overrides,
  });
