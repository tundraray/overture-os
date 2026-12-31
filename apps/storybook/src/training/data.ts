import { http, HttpResponse } from 'msw';

import {
  TestRunViewSchema,
  TrainingViewSchema,
  type Assessment,
  type AttemptOutcome,
  type TestRunView,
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

export const assessed = (
  quality: number,
  extra: { critical?: string[]; reason?: string } = {},
): Assessment => ({
  kind: 'assessed',
  scores: {
    correctness: Math.round(quality),
    completeness: Math.floor(quality),
    goal_fit: Math.ceil(quality),
    grounding: 3,
  },
  critical: [],
  quality,
  reason: 'The answer names the gateway failure and the time it began.',
  ...extra,
});

export const WRONG_GATEWAY = assessed(1.7, {
  critical: ['it named the wrong payment gateway'],
  reason: 'The cause is wrong, so the advice does not help.',
});

export const UNASSESSED: Assessment = {
  kind: 'not_assessed',
  cause: 'insufficient_data',
  reason: 'the logs of that night are gone',
};

const numbers = (costUsd: number, solved: number, toolCalls: number) => ({
  durationMs: toolCalls * 9000,
  steps: toolCalls + 4,
  modelCalls: toolCalls + 6,
  toolCalls,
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
  solved,
  costPerSolved: solved === 0 ? null : costUsd / solved,
});

export const outcome = (
  overrides: Partial<AttemptOutcome> = {},
): AttemptOutcome => ({
  assessed: 3,
  tasks: 3,
  passed: true,
  failure: null,
  quality: 3.7,
  baseQuality: 3.3,
  attempt: numbers(0.54, 3, 9),
  base: numbers(0.63, 2, 14),
  costUsd: 0.7,
  threshold: 3,
  drop: 0.3,
  ...overrides,
});

const PROMPT =
  'Find the causes of the errors. Read the logs service by service.';

export const BASE_TEXTS: TrainingView['base'] = {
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

const PROPOSED_TEXTS: TrainingView['base'] = {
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

const TASKS = [
  'Why have payments been failing since 14:00?',
  'What slowed the checkout down on Friday night?',
  'Which service returned the most errors this week?',
];

const replay = (index: number, costUsd: number, toolCalls: number) => ({
  ...numbers(costUsd, 0, toolCalls),
  ending: 'completed' as const,
  conversationId: fixtureId(100 + index),
});

type Attempt = TrainingView['attempts'][number];

export const attempt = (
  number: number,
  overrides: Partial<Attempt> = {},
): Attempt => ({
  number,
  version: 3 + number,
  hypothesis: {
    observation:
      'In 2 tasks of 3 the agent asked for the same logs three times.',
    change: 'The logs are collected by one script.',
    expectedEffect: 'A solved task costs 20% less.',
    risk: 'The script does not know new services.',
  },
  texts: PROPOSED_TEXTS,
  pairs: TASKS.map((_, index) => ({
    base: index === 0 ? assessed(2.3) : assessed(3.3),
    attempt: assessed(3.7),
    replay: replay(number * 10 + index, 0.18, 9),
    solved: { base: index !== 0, attempt: true },
  })),
  outcome: outcome(),
  standing: { kind: 'recommended', as: ['cost', 'balanced'] },
  canActivate: true,
  activatedAt: null,
  ...overrides,
});

/** The second attempt of the finished round: passed, but no recommendation chose it. */
export const NOT_BETTER = attempt(2, {
  outcome: outcome({ quality: 3.4, attempt: numbers(0.72, 2, 16) }),
  standing: { kind: 'not_better' },
});

/** The third: a critical error on the first task. */
export const FAILED_CHECK = attempt(3, {
  outcome: outcome({
    passed: false,
    failure: 'critical_error',
    quality: 2.9,
  }),
  standing: { kind: 'failed_check' },
  pairs: [
    {
      base: assessed(2.3),
      attempt: WRONG_GATEWAY,
      replay: replay(30, 0.2, 11),
      solved: { base: false, attempt: false },
    },
    {
      base: assessed(3.3),
      attempt: assessed(3.3),
      replay: replay(31, 0.2, 10),
      solved: { base: true, attempt: true },
    },
    {
      base: assessed(3.3),
      attempt: UNASSESSED,
      replay: null,
      solved: null,
    },
  ],
});

export const trainingView = (
  overrides: Partial<TrainingView> = {},
): TrainingView =>
  TrainingViewSchema.parse({
    startedAt: FIXTURE_TIME,
    round: 1,
    baseVersion: 3,
    status: 'done',
    failureReason: null,
    cappedAt: null,
    spentUsd: 1.62,
    capUsd: 2,
    pool: [
      { number: 1, subject: 'Replay the past tasks', status: 'completed' },
      { number: 2, subject: 'Propose the first change', status: 'completed' },
      { number: 3, subject: 'Judge the answers', status: 'completed' },
    ],
    activeVersion: 3,
    goal: 'Make the review of an incident cheaper',
    attemptLimit: 3,
    openAttempt: null,
    base: BASE_TEXTS,
    tasks: TASKS.map((task, index) => ({
      task,
      replay: replay(index, 0.21, 14),
    })),
    attempts: [attempt(1), NOT_BETTER, FAILED_CHECK],
    payback: 24,
    roundEnd: 'attempt_limit',
    ...overrides,
  });

/** A running round: the first attempt is judged, the second is being judged, the third waits for its version. */
export const runningTraining = () =>
  trainingView({
    status: 'running',
    roundEnd: null,
    payback: null,
    spentUsd: 0.9,
    openAttempt: 3,
    pool: [
      { number: 1, subject: 'Replay the past tasks', status: 'completed' },
      { number: 2, subject: 'Propose the second change', status: 'completed' },
      { number: 3, subject: 'Judge the answers', status: 'in_progress' },
    ],
    attempts: [
      attempt(1),
      attempt(2, {
        outcome: null,
        standing: null,
        canActivate: false,
        pairs: [
          {
            base: assessed(2.3),
            attempt: assessed(3.3),
            replay: replay(20, 0.19, 10),
            solved: null,
          },
          {
            base: assessed(3.3),
            attempt: null,
            replay: replay(21, 0.2, 12),
            solved: null,
          },
          { base: null, attempt: null, replay: null, solved: null },
        ],
      }),
    ],
  });

export const trainingHandler = (view: TrainingView) =>
  http.get('/api/library/:id/training/:trainingId', () =>
    HttpResponse.json(view),
  );

type TestResult = TestRunView['tests'][number]['rounds'][number];

const result = (
  index: number,
  verdict: TestResult['verdict'],
  assessment: TestResult['assessment'],
  reason: string | null = null,
): TestResult => ({
  errors: 0,
  toolCalls: 8,
  costUsd: 0.12,
  conversationId: fixtureId(200 + index),
  verdict,
  reason,
  assessment,
});

type Round = TestRunView['rounds'][number];

const testRound = (
  fix: number,
  passed: number,
  overrides: Partial<Round> = {},
): Round => ({
  versionId: fixtureId(50 + fix),
  version: fix + 1,
  fix,
  errors: fix === 0 ? 2 : 0,
  toolCalls: 24 - fix * 5,
  costUsd: 0.36 - fix * 0.08,
  passed,
  total: 3,
  hypothesis: null,
  texts: fix === 0 ? BASE_TEXTS : PROPOSED_TEXTS,
  canActivate: false,
  ...overrides,
});

/** The record of the agent a test run created, as GET /api/library lists it. */
export const agentRecord = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({ id: AGENT, kind: 'deep_agent', name: 'Log review' }),
  ]),
);

export const testRunView = (
  overrides: Partial<TestRunView> = {},
): TestRunView =>
  TestRunViewSchema.parse({
    id: TEST_RUN,
    startedAt: FIXTURE_TIME,
    status: 'done',
    failureReason: null,
    cappedAt: null,
    spentUsd: 0.86,
    capUsd: 2,
    pool: [
      { number: 1, subject: 'Create the agent', status: 'completed' },
      { number: 2, subject: 'Run the three tests', status: 'completed' },
      { number: 3, subject: 'Fix what failed', status: 'completed' },
    ],
    phase: 'result',
    agent: {
      id: AGENT,
      name: 'Log review',
      description: 'Looks for the causes of errors in the logs',
      deleted: false,
      content: deepAgentContent(),
    },
    tests: [
      {
        task: TASKS[0],
        expected: 'Names the failed gateway and the time it began.',
        rounds: [
          result(
            0,
            'failed',
            assessed(2.7, {
              critical: ['it made up the incident number'],
              reason: 'The failure is named, the time it began is not.',
            }),
          ),
          result(1, 'passed', assessed(3.7)),
        ],
      },
      {
        task: TASKS[1],
        expected: 'Points to the slow database query.',
        rounds: [
          result(2, 'passed', assessed(3.3)),
          result(3, 'passed', assessed(3.7)),
        ],
      },
      {
        task: TASKS[2],
        expected: 'Gives the service and the number of errors.',
        rounds: [
          result(4, 'failed', { kind: 'no_result' }),
          result(5, 'unchecked', UNASSESSED),
        ],
      },
    ],
    rounds: [testRound(0, 1), testRound(1, 2, { canActivate: true })],
    fixSkipped: null,
    fixExplanation: null,
    activatedAt: null,
    activeVersion: 1,
    canDelete: true,
    ...overrides,
  });

/** The first round while its tests are still running: one judged, one waiting, one not started. */
export const workingTestRun = () => {
  const view = testRunView();
  const [first, second, third] = view.tests;
  return testRunView({
    status: 'running',
    phase: 'working',
    canDelete: false,
    spentUsd: 0.2,
    pool: [
      { number: 1, subject: 'Create the agent', status: 'completed' },
      { number: 2, subject: 'Run the three tests', status: 'in_progress' },
    ],
    tests: [
      { ...first!, rounds: first!.rounds.slice(0, 1) },
      {
        ...second!,
        rounds: [{ ...second!.rounds[0]!, verdict: null, assessment: null }],
      },
      { ...third!, rounds: [] },
    ],
    rounds: [testRound(0, 0, { canActivate: false })],
  });
};

export const testRunHandler = (view: TestRunView) =>
  http.get('/api/test-runs/:testRunId', () => HttpResponse.json(view));
