import { z } from 'zod';
import {
  DeepAgentContentSchema,
  IdSchema,
  ScriptSchema,
  SkillContentSchema,
  StartableKindSchema,
} from './library';
import { LanguageSchema } from '../access/identity';
import { SessionTaskStatusSchema, TaskStatusSchema } from './runtime';
import { ApiErrorSchema } from '../conversations/threads';

/**
 * The trainer's own tools (design-training.md); `try_script` is `TRY_SCRIPT_TOOL`. Read by position: a new tool goes
 * last. `retrain` starts a new round of a training (trainer-continue design-server.md, KD-4); `list_models` lists the
 * chat models the trainer's owner may use now, with prices and features.
 */
export const TRAINER_TOOLS = [
  'past_tasks',
  'read_past_task',
  'read_past_document',
  'agent_memory',
  'agent_definition',
  'propose_version',
  'retrain',
  'list_models',
] as const;

/**
 * Runs per run of its deep agent of a subagent the trainer creates (`create_agent`) or adds (`propose_version`): the
 * code's constant, no setting holds it (create-and-test KD-3).
 */
export const CREATED_SUBAGENT_MAX_RUNS = 3;

/** The chat's tool that starts the trainer of a test run as its sub-agent, offered for a message with `{ kind: 'trainer' }`. */
export const START_TRAINER_TOOL = 'start_trainer';

/** Decision kind of a `propose_plan` card: the user confirms the plan of the new agent, or refuses it with a comment. */
export const TRAINER_PLAN_CONFIRMATION = 'trainer.plan';
/** Decision kind of an `offer_agent` card: the user takes the offered agent, or refuses it with a comment. */
export const TRAINER_OFFER_CONFIRMATION = 'trainer.offer';

/** The tools only the test-run mode of the trainer has (design-trainer-dialog.md). */
export const TEST_RUN_TOOLS = [
  'library_overview',
  'offer_agent',
  'propose_plan',
  'create_agent',
  'test_results',
  'activate_version',
  'list_versions',
] as const;

/** The trainer's own tools and those of its test run: their results are the platform's, not an outside server's. */
export const TRAINING_TOOLS: readonly string[] = [
  ...TRAINER_TOOLS,
  ...TEST_RUN_TOOLS,
];

/** Limits of a test run: the description the chat gives the trainer, the number of tests and each test text. */
export const TEST_RUN_DESCRIPTION_MAX = 4000;
export const TEST_RUN_TESTS_MAX = 5;
export const TEST_TEXT_MAX_CHARS = 2000;

/** Error codes of the training routes (design-training.md); also RECORD_NOT_FOUND and START_REFUSED. */
export const TrainingErrorCode = {
  TRAINING_FORBIDDEN: 'TRAINING_FORBIDDEN',
  SELF_LEARNING_OFF: 'SELF_LEARNING_OFF',
  TRAINING_RUNNING: 'TRAINING_RUNNING',
  TRAINING_NO_PAST_TASKS: 'TRAINING_NO_PAST_TASKS',
  TRAINING_NOT_FOUND: 'TRAINING_NOT_FOUND',
  TRAINING_NOT_ACTIVATABLE: 'TRAINING_NOT_ACTIVATABLE',
  TRAINING_BASE_CHANGED: 'TRAINING_BASE_CHANGED',
  TRAINING_SKILL_UNAVAILABLE: 'TRAINING_SKILL_UNAVAILABLE',
  TEST_RUN_RUNNING: 'TEST_RUN_RUNNING',
  TRAINER_NOT_ACCEPTING: 'TRAINER_NOT_ACCEPTING',
} as const;
export type TrainingErrorCode =
  (typeof TrainingErrorCode)[keyof typeof TrainingErrorCode];

/** A training's state, from its root task's status. */
export const TrainingStatusSchema = z.enum([
  'running',
  'done',
  'stopped',
  'failed',
]);
export type TrainingStatus = z.infer<typeof TrainingStatusSchema>;

/** Response of GET /api/library/:id/training: what the card needs. Without `canTrain` there is no training in it. */
export const TrainingStateSchema = z.object({
  canTrain: z.boolean(),
  /** The flag of the agent's active version. */
  selfLearning: z.boolean(),
  /** The cap a training started now gets. */
  capUsd: z.number(),
  /** The attempt limit a round started now gets. */
  attemptLimit: z.number().int().positive(),
  running: z
    .object({
      id: z.uuid(),
      startedAt: z.iso.datetime(),
      spentUsd: z.number(),
      capUsd: z.number(),
      startedByMe: z.boolean(),
    })
    .nullable(),
  lastFinished: z
    .object({
      id: z.uuid(),
      finishedAt: z.iso.datetime(),
      status: TrainingStatusSchema,
      /** The latest round has at least one recommendation. */
      recommended: z.boolean(),
    })
    .nullable(),
});
export type TrainingState = z.infer<typeof TrainingStateSchema>;

const countSchema = z.number().int().nonnegative();

/**
 * A run's numbers, counted by code from the platform's records: how it ended, its time from its task's creation to its
 * end, the steps, calls and tokens of the run and every agent under it, and the user's re-asks (a replay has none).
 * `inputTokens` already holds the cache tokens; the cache is shown apart, never added to it.
 */
export const RunNumbersSchema = z.object({
  ending: TaskStatusSchema,
  durationMs: countSchema,
  steps: countSchema,
  modelCalls: countSchema,
  toolCalls: countSchema,
  subagents: countSchema,
  /** How deep the run handed work down: 0 — no subagent. */
  depth: countSchema,
  inputTokens: countSchema,
  outputTokens: countSchema,
  cacheReadTokens: countSchema,
  cacheWriteTokens: countSchema,
  costUsd: z.number().nonnegative(),
  errors: z.object({
    invalidArguments: countSchema,
    refusals: countSchema,
    /** Connection failures and MCP errors. */
    connection: countSchema,
    limits: countSchema,
    /** Errors of procedures and scripts. */
    procedures: countSchema,
  }),
  reAsks: countSchema,
});
export type RunNumbers = z.infer<typeof RunNumbersSchema>;

/** The sides of an answer the judge scores, each from 0 to 4. */
export const QualityDimensionSchema = z.enum([
  'correctness',
  'completeness',
  'goal_fit',
  'grounding',
  'requirements',
  'completion',
  'usefulness',
]);
export type QualityDimension = z.infer<typeof QualityDimensionSchema>;

/** The fewest assessed tasks an attempt passes its check with: a round starts with no fewer past tasks, and one left with fewer after its base replays opens no attempt. */
export const ASSESSED_TASKS_MIN = 3;

/**
 * The assessment of one answer: `assessed` — the scores of the dimensions that count, the critical errors and their
 * mean; `no_result` — the run failed or ended without an answer, quality 0 with the critical error "no result", unless
 * the other answer of its pair has none either: such a pair counts for neither side;
 * `not_assessed` — why the answer has no assessment.
 */
export const AssessmentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('assessed'),
    scores: z.partialRecord(
      QualityDimensionSchema,
      z.number().int().min(0).max(4),
    ),
    critical: z.array(z.string()),
    quality: z.number().min(0).max(4),
    reason: z.string(),
  }),
  z.object({ kind: z.literal('no_result') }),
  z.object({
    kind: z.literal('not_assessed'),
    cause: z.enum([
      'insufficient_data',
      'no_valid_answer',
      'judge_ended',
      'start_refused',
    ]),
    reason: z.string(),
  }),
]);
export type Assessment = z.infer<typeof AssessmentSchema>;

/** The numbers of one side of an attempt, summed over its assessed tasks, with the tasks it solved. */
const SideNumbersSchema = RunNumbersSchema.omit({ ending: true }).extend({
  solved: countSchema,
  /** `null` — no task solved. */
  costPerSolved: z.number().nonnegative().nullable(),
});

/**
 * The outcome of an attempt, written once when its last pair is decided: the check with its failure, the quality of
 * the attempt and of the base in its pairs (`null` — no pair assessed), the numbers of both sides, the attempt's
 * spend and the quality threshold and allowed drop it was decided by.
 */
export const AttemptOutcomeSchema = z.object({
  assessed: countSchema,
  tasks: countSchema,
  passed: z.boolean(),
  failure: z
    .enum(['critical_error', 'below_threshold', 'below_base', 'low_coverage'])
    .nullable(),
  quality: z.number().nullable(),
  baseQuality: z.number().nullable(),
  attempt: SideNumbersSchema,
  base: SideNumbersSchema,
  costUsd: z.number().nonnegative(),
  threshold: z.number(),
  drop: z.number(),
});
export type AttemptOutcome = z.infer<typeof AttemptOutcomeSchema>;

/**
 * The share of the cost per solved task an attempt saves against the base in its pairs; `null` — not defined, as
 * when a side solved nothing.
 */
export function costSaving({ attempt, base }: AttemptOutcome): number | null {
  return attempt.costPerSolved === null ||
    base.costPerSolved === null ||
    base.costPerSolved === 0
    ? null
    : 1 - attempt.costPerSolved / base.costPerSolved;
}

/**
 * Why a round ended: its summary's reason (`low_coverage` — too few past tasks were left to replay an attempt on), or
 * `stopped` — written when a user's message reaches a round stopped, capped or failed before its end.
 */
export const RoundEndSchema = z.enum([
  'attempt_limit',
  'nothing_to_improve',
  'budget',
  'low_coverage',
  'stopped',
]);
export type RoundEnd = z.infer<typeof RoundEndSchema>;

/** The three recommendations of a round. */
export const RecommendationSchema = z.enum(['quality', 'cost', 'balanced']);
export type Recommendation = z.infer<typeof RecommendationSchema>;

/**
 * Where an assessed attempt stands in its round: chosen by one or more recommendations, better than the base by a
 * recommendation's rule but not chosen, passed but not better, or failed its check.
 */
export const StandingSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('recommended'),
    as: z.array(RecommendationSchema).min(1),
  }),
  z.object({ kind: z.literal('better') }),
  z.object({ kind: z.literal('not_better') }),
  z.object({ kind: z.literal('failed_check') }),
]);
export type Standing = z.infer<typeof StandingSchema>;

/**
 * The outcome of a training round, carried by the `notice` that sums it up: the number of its assessed attempts, the
 * attempts its recommendations chose, by version number, each once with its number in the round and its
 * recommendations (empty — none), the number of the round's base version and why the round ended.
 */
export const TrainingRoundSchema = z.object({
  attempts: countSchema,
  recommended: z.array(
    z.object({
      version: z.number().int().positive(),
      attempt: z.number().int().positive(),
      as: z.array(RecommendationSchema).min(1),
    }),
  ),
  baseVersion: z.number().int().positive(),
  roundEnd: RoundEndSchema.exclude(['stopped']),
});
export type TrainingRound = z.infer<typeof TrainingRoundSchema>;

/** The most characters of a training's goal: the start's and each new round's. */
export const TRAINING_GOAL_MAX = 2000;

/**
 * Body of POST /api/library/:id/training: the language of the page, which the conversation's title and first message are
 * written in, and the user's goal of the training, if any.
 */
export const StartTrainingBodySchema = z.object({
  language: LanguageSchema,
  goal: z.string().trim().min(1).max(TRAINING_GOAL_MAX).optional(),
});
export type StartTrainingBody = z.infer<typeof StartTrainingBodySchema>;

/** Why a version a training or a test run proposed should be better: what was seen, the change, its effect and risk. */
export const HypothesisSchema = z.object({
  observation: z.string().trim().min(1),
  change: z.string().trim().min(1),
  expectedEffect: z.string().trim().min(1),
  risk: z.string().trim().min(1),
});
export type Hypothesis = z.infer<typeof HypothesisSchema>;

/**
 * One task of a training's latest round in `trainings.base_replays`: the past task, the base's replay of it once it
 * starts and why the task left the round, if it did.
 */
export const BaseReplaySchema = z.object({
  pastConversationId: z.uuid(),
  replayId: z.uuid().nullable(),
  excluded: z.string().nullable(),
});
export type BaseReplay = z.infer<typeof BaseReplaySchema>;

/**
 * One pair of an attempt, at the position of its task in `base_replays`: the attempt's replay, the judge's run and the
 * assessments of the base's and the attempt's answers.
 */
export const AttemptPairSchema = z.object({
  replayId: z.uuid().nullable(),
  judgeRunId: z.uuid().nullable(),
  base: AssessmentSchema.nullable(),
  attempt: AssessmentSchema.nullable(),
});
export type AttemptPair = z.infer<typeof AttemptPairSchema>;

const AttemptBaseSchema = z.object({
  round: z.number().int().positive(),
  number: z.number().int().positive(),
  startSpentUsd: z.number().nonnegative(),
  pairs: z.array(AttemptPairSchema),
});

/**
 * One attempt of a training in `trainings.attempts`: its round and number in it, the training's spend when it opened
 * and its pairs, at one of three stages — proposing (no version yet), assessing (a version, no outcome) and assessed
 * (a version, its outcome and when it was switched on).
 */
export const AttemptSchema = z.union([
  AttemptBaseSchema.extend({
    versionId: z.null(),
    outcome: z.null(),
    activatedAt: z.null(),
  }),
  AttemptBaseSchema.extend({
    versionId: z.uuid(),
    outcome: z.null(),
    activatedAt: z.null(),
  }),
  AttemptBaseSchema.extend({
    versionId: z.uuid(),
    outcome: AttemptOutcomeSchema,
    activatedAt: z.iso.datetime().nullable(),
  }),
]);
export type Attempt = z.infer<typeof AttemptSchema>;
/** An attempt with its version: assessing or assessed. */
export type VersionedAttempt = Exclude<Attempt, { versionId: null }>;
/** An attempt with its outcome. */
export type AssessedAttempt = Extract<Attempt, { outcome: AttemptOutcome }>;

/** A preloaded skill of a version: the record, its name and the number of the pinned version. */
const VersionSkillFields = {
  recordId: IdSchema,
  name: z.string(),
  version: z.number().int().positive(),
};

/**
 * A preloaded skill of a version, by its pair. A skill the training wrote carries its version's content: `new` — a
 * new draft record, `version` — a new version of an existing skill, with the content of the version of the same skill
 * the compared version pins (`null` — it pins none); `null` — a skill the training did not write.
 */
export const VersionSkillSchema = z.discriminatedUnion('draft', [
  z.object({ ...VersionSkillFields, draft: z.null() }),
  z.object({
    ...VersionSkillFields,
    draft: z.literal('new'),
    content: SkillContentSchema,
  }),
  z.object({
    ...VersionSkillFields,
    draft: z.literal('version'),
    content: SkillContentSchema,
    baseContent: SkillContentSchema.nullable(),
  }),
]);
export type VersionSkill = z.infer<typeof VersionSkillSchema>;

const { model, servers } = DeepAgentContentSchema.shape;

/**
 * The model, servers, prompts, scripts, procedures and skills of a version, side by side with the other on the result
 * screen; each subagent with its own model and servers.
 */
const VersionTextsSchema = z.object({
  model,
  servers,
  prompt: z.string(),
  subagents: z.array(
    z.object({ name: z.string(), prompt: z.string(), model, servers }),
  ),
  scripts: z.array(ScriptSchema),
  procedures: DeepAgentContentSchema.shape.procedures,
  skills: z.array(VersionSkillSchema),
});

/** A test run's numbers of a run, counted on read; `conversationId` — `null` once the run's agent is deleted. */
const ReplayNumbersSchema = z.object({
  errors: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  costUsd: z.number(),
});
const ReplaySchema = ReplayNumbersSchema.extend({
  conversationId: z.uuid().nullable(),
});

const PoolSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    subject: z.string(),
    status: SessionTaskStatusSchema,
    /** A test run's fix task closed without a round because every test passed: it reads "Not needed", not done. */
    skipped: z.boolean().optional(),
  }),
);

/** A replay of a training's round: its conversation and its numbers. */
const RoundReplaySchema = RunNumbersSchema.extend({ conversationId: z.uuid() });

/** Response of GET /api/library/:id/training/:trainingId (design-training.md, `TrainingView`), for its starter only. */
export const TrainingViewSchema = z.object({
  agent: z.object({ id: z.uuid(), name: z.string() }),
  /** The start of the latest round; the training's start in round 1. */
  startedAt: z.iso.datetime(),
  /** The number of the latest round, from 1. */
  round: z.number().int().positive(),
  baseVersion: z.number().int().positive(),
  status: TrainingStatusSchema,
  failureReason: z.string().nullable(),
  cappedAt: z.iso.datetime().nullable(),
  spentUsd: z.number(),
  capUsd: z.number(),
  pool: PoolSchema,
  activeVersion: z.number().int().positive(),
  /** The goal of the latest round; `null` — none was given. */
  goal: z.string().nullable(),
  /** The attempt limit the round decides its next attempt by. */
  attemptLimit: z.number().int().positive(),
  /** The number of the latest round's attempt that has no version yet; `null` — none. */
  openAttempt: z.number().int().positive().nullable(),
  base: VersionTextsSchema,
  /** The tasks of the latest round in order. */
  tasks: z.array(
    z.object({
      /** `null` for a past task its owner deleted or one of a project the starter does not see. */
      task: z.string().nullable(),
      /** The base's replay; `null` — it did not start. */
      replay: RoundReplaySchema.nullable(),
      /** Why the task left the round; `null` — it did not. */
      excluded: z.string().nullable(),
    }),
  ),
  /** The latest round's attempts with a version, by number. */
  attempts: z.array(
    z.object({
      number: z.number().int().positive(),
      version: z.number().int().positive(),
      hypothesis: HypothesisSchema.nullable(),
      texts: VersionTextsSchema,
      /** One pair per task, at the task's position. */
      pairs: z.array(
        z.object({
          base: AssessmentSchema.nullable(),
          attempt: AssessmentSchema.nullable(),
          /** The attempt's replay; `null` — it did not start. */
          replay: RoundReplaySchema.nullable(),
          /** Whether each side's answer is solved; `null` — no outcome yet, or a side is not assessed. */
          solved: z
            .object({ base: z.boolean(), attempt: z.boolean() })
            .nullable(),
        }),
      ),
      /** `null` until the attempt is assessed. */
      outcome: AttemptOutcomeSchema.nullable(),
      /** `null` until the attempt is assessed. */
      standing: StandingSchema.nullable(),
      canActivate: z.boolean(),
      activatedAt: z.iso.datetime().nullable(),
    }),
  ),
  /** Solved tasks until the training pays back with the cost recommendation; `null` — none, or not defined. */
  payback: z.number().int().nonnegative().nullable(),
  /** Why the latest round ended; `null` — it has not ended. */
  roundEnd: RoundEndSchema.nullable(),
});
export type TrainingView = z.infer<typeof TrainingViewSchema>;

/** Response of POST /api/library/:id/training (201): the training's id, also its conversation's. */
export const TrainingStartedSchema = z.object({ trainingId: z.uuid() });
export type TrainingStarted = z.infer<typeof TrainingStartedSchema>;

/** Response of POST /api/library/:id/training/:trainingId/activate. */
export const TrainingActivatedSchema = z.object({
  version: z.number().int().positive(),
  activatedAt: z.iso.datetime(),
});
export type TrainingActivated = z.infer<typeof TrainingActivatedSchema>;

/** 409 TEST_RUN_RUNNING: the conversation the user's unfinished test run is in, and its title (KD-8). */
export const TestRunRunningErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal(TrainingErrorCode.TEST_RUN_RUNNING),
  threadId: IdSchema,
  threadTitle: z.string(),
});
export type TestRunRunningError = z.infer<typeof TestRunRunningErrorSchema>;

/**
 * Why a skill the version preloads stops its activation: its record is deleted or not the starter's to attach to
 * this agent (`unavailable`), or the name of a record the training drafted is taken (`name_taken`).
 */
export const SkillUnavailableReasonSchema = z.enum([
  'unavailable',
  'name_taken',
]);
export type SkillUnavailableReason = z.infer<
  typeof SkillUnavailableReasonSchema
>;

/** 409 TRAINING_SKILL_UNAVAILABLE of an activation: the first skill of the version that failed, by name, and why. */
export const TrainingSkillUnavailableErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal(TrainingErrorCode.TRAINING_SKILL_UNAVAILABLE),
  skill: z.string(),
  reason: SkillUnavailableReasonSchema,
});
export type TrainingSkillUnavailableError = z.infer<
  typeof TrainingSkillUnavailableErrorSchema
>;

/** Body of the activation of a training's attempt or a test run's version: the version's number. */
export const ActivateVersionBodySchema = z.object({
  version: z.number().int().positive(),
});
export type ActivateVersionBody = z.infer<typeof ActivateVersionBodySchema>;

/** The judge's verdict on one test answer (design-test-run.md, KD-5). */
export const TestVerdictSchema = z.enum(['passed', 'failed', 'unchecked']);
export type TestVerdict = z.infer<typeof TestVerdictSchema>;

/** One test's round in `trainings.tests`; `runId` — the run's conversation, empty until it starts. */
const TestRunRoundSchema = z.object({
  runId: z.uuid().nullable(),
  verdict: TestVerdictSchema.nullable(),
  reason: z.string().nullable(),
  /** The judge's run on the test's run once it completed (judge-agent KD-4); empty until it starts. */
  judgeRunId: z.uuid().nullable().default(null),
  /** The judge's assessment of the run's answer; `null` until the judge ends. */
  assessment: AssessmentSchema.nullable(),
});

/** One element of `trainings.tests` (design-trainer-dialog.md, KD-7): round k is position k − 1; none — not started. */
export const TestRunTestSchema = z.object({
  task: z.string(),
  expected: z.string(),
  rounds: z.array(TestRunRoundSchema),
});
export type TestRunTest = z.infer<typeof TestRunTestSchema>;

/** `trainings.plan`: the plan of the agent the user confirmed (design-trainer-dialog.md, KD-3). */
export const TestRunPlanSchema = z.object({
  name: z.string(),
  description: z.string(),
  servers: z.array(z.string()),
});
export type TestRunPlan = z.infer<typeof TestRunPlanSchema>;

/** Content of a `trainer.plan` card: the plan and the tests it names. */
export const TrainerPlanCardSchema = TestRunPlanSchema.extend({
  tests: z.array(TestRunTestSchema.pick({ task: true, expected: true })),
});
export type TrainerPlanCard = z.infer<typeof TrainerPlanCardSchema>;

/** Content of a `trainer.offer` card: the offered agent and how it fits the task. */
export const TrainerOfferCardSchema = z.object({
  agent: z.object({
    id: IdSchema,
    kind: StartableKindSchema,
    name: z.string(),
    description: z.string(),
  }),
  why: z.string(),
});
export type TrainerOfferCard = z.infer<typeof TrainerOfferCardSchema>;

/**
 * The subjects of a test run's four tasks, in their order. They are stored as they are here; the web shows them in the
 * page's language.
 */
export const TEST_RUN_TASK_SUBJECTS = {
  create: 'Create the agent',
  firstTest: 'Test the first version',
  fix: 'Fix and test again',
  summary: 'Sum up',
} as const;
export type TestRunTaskKey = keyof typeof TEST_RUN_TASK_SUBJECTS;

/** The subject of the task requested round `round` adds to the pool; its presence marks the round requested. */
export function requestedRoundSubject(round: number): string {
  return `Fix ${round - 1}: fix and test`;
}

const REQUESTED_ROUND_SUBJECT = /^Fix (\d+): fix and test$/;

/** The number of the fix a requested round's task names in its subject; `null` for any other subject. */
export function requestedFixOf(subject: string): number | null {
  const fix = REQUESTED_ROUND_SUBJECT.exec(subject)?.[1];
  return fix === undefined ? null : Number(fix);
}

/** The subjects of a training's tasks its round starts with and ends by: the server writes them, the web translates them. */
export const TRAINING_TASK_SUBJECTS = {
  choose: 'Choose past tasks',
  replayBase: 'Replay the base',
  review: 'Review past runs',
  summary: 'Sum up the round',
} as const;
export type TrainingTaskKey = keyof typeof TRAINING_TASK_SUBJECTS;

/** The ends of the subjects of an attempt's two tasks: the model's proposal, the platform's replay and assessment. */
const ATTEMPT_TASK_SUBJECTS = {
  propose: 'propose a version',
  replay: 'replay and assess',
} as const;
export type AttemptTaskKind = keyof typeof ATTEMPT_TASK_SUBJECTS;

/** The subject of the task `kind` attempt `attempt` adds to a training's pool. */
export function attemptTaskSubject(
  attempt: number,
  kind: AttemptTaskKind,
): string {
  return `Attempt ${attempt}: ${ATTEMPT_TASK_SUBJECTS[kind]}`;
}

const ATTEMPT_TASK_SUBJECT = /^Attempt (\d+): (.+)$/;

/** The attempt and the kind of the task an attempt's subject names; `null` for any other subject. */
export function attemptTaskOf(
  subject: string,
): { readonly attempt: number; readonly kind: AttemptTaskKind } | null {
  const [, attempt, end] = ATTEMPT_TASK_SUBJECT.exec(subject) ?? [];
  if (end === ATTEMPT_TASK_SUBJECTS.propose)
    return { attempt: Number(attempt), kind: 'propose' };
  if (end === ATTEMPT_TASK_SUBJECTS.replay)
    return { attempt: Number(attempt), kind: 'replay' };
  return null;
}

/** A run the trainer starts: the judge of an attempt's pair of replays, a test of the created agent or the judge of that test. */
export type TrainerRun =
  | {
      readonly kind: 'pairJudge';
      readonly pair: number;
      readonly attempt: number;
    }
  | { readonly kind: 'test'; readonly test: number }
  | { readonly kind: 'testJudge'; readonly test: number };

/** The description a run of the trainer is stored with; the web shows it in the page's language. */
export function trainerRunDescription(run: TrainerRun): string {
  switch (run.kind) {
    case 'pairJudge':
      return `Judge of pair ${run.pair} of attempt ${run.attempt}`;
    case 'test':
      return `Test ${run.test}`;
    case 'testJudge':
      return `Judge of test ${run.test}`;
  }
}

const PAIR_JUDGE_DESCRIPTION = /^Judge of pair (\d+) of attempt (\d+)$/;
const TEST_DESCRIPTION = /^Test (\d+)$/;
const TEST_JUDGE_DESCRIPTION = /^Judge of test (\d+)$/;

/** The run of the trainer a description names; `null` for any other description. */
export function trainerRunOf(description: string): TrainerRun | null {
  const [, pair, attempt] = PAIR_JUDGE_DESCRIPTION.exec(description) ?? [];
  if (pair !== undefined && attempt !== undefined)
    return { kind: 'pairJudge', pair: Number(pair), attempt: Number(attempt) };
  const test = TEST_DESCRIPTION.exec(description)?.[1];
  if (test !== undefined) return { kind: 'test', test: Number(test) };
  const judged = TEST_JUDGE_DESCRIPTION.exec(description)?.[1];
  if (judged !== undefined) return { kind: 'testJudge', test: Number(judged) };
  return null;
}

/** Where a test run is (design-trainer-dialog.md): `ended` — it finished without a result or an agent taken. */
export const TestRunPhaseSchema = z.enum([
  'dialog',
  'working',
  'result',
  'ended',
  'taken',
]);
export type TestRunPhase = z.infer<typeof TestRunPhaseSchema>;

/**
 * Why a trainer takes no message now (trainer-continue design-server.md, KD-1): the reason of 409
 * `TRAINER_NOT_ACCEPTING`; none — it takes one. `test_run` — the trainer of a test run never does: the user answers
 * its cards.
 */
export const TrainerClosedReasonSchema = z.enum([
  'working',
  'agent_deleted',
  'test_run',
]);
export type TrainerClosedReason = z.infer<typeof TrainerClosedReasonSchema>;

/** A test's result in one round of the view: the verdict, the judge's assessment and the run's numbers. */
const TestResultSchema = ReplaySchema.extend({
  verdict: TestVerdictSchema.nullable(),
  reason: z.string().nullable(),
  assessment: AssessmentSchema.nullable(),
});

/** Response of GET /api/test-runs/:testRunId (design-trainer-dialog.md, `TestRunView`). */
export const TestRunViewSchema = z.object({
  id: z.uuid(),
  /** What the chat asked the trainer for. */
  description: z.string(),
  startedAt: z.iso.datetime(),
  status: TrainingStatusSchema,
  failureReason: z.string().nullable(),
  cappedAt: z.iso.datetime().nullable(),
  spentUsd: z.number(),
  capUsd: z.number(),
  pool: PoolSchema,
  phase: TestRunPhaseSchema,
  /** `null` until the user confirms a plan. */
  plan: TestRunPlanSchema.nullable(),
  taken: z.object({ id: IdSchema, name: z.string() }).nullable(),
  /** `null` until the trainer creates the agent; `content` is the active version when the run made it, else version 1. */
  agent: z
    .object({
      id: z.uuid(),
      name: z.string(),
      description: z.string(),
      deleted: z.boolean(),
      content: DeepAgentContentSchema,
    })
    .nullable(),
  /** Each test's results by round: round k is position k − 1, a round not started has none. */
  tests: z.array(
    z.object({
      task: z.string(),
      expected: z.string(),
      rounds: z.array(TestResultSchema),
    }),
  ),
  /** One round per version of the run, in order: round k is on version k. */
  rounds: z.array(
    ReplayNumbersSchema.extend({
      versionId: IdSchema,
      version: z.number().int().positive(),
      /** The number the round goes by to the user: 0 — the first version, n — fix n of the run, whatever its `version`. */
      fix: z.number().int().nonnegative(),
      passed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      /** Why the trainer proposed the version; `null` in round 1. */
      hypothesis: HypothesisSchema.nullable(),
      texts: VersionTextsSchema,
      canActivate: z.boolean(),
      /** A round the user asked for after the summary. */
      requested: z.boolean(),
    }),
  ),
  /**
   * What became of the automatic fix: not needed, also after a round the user asked for, nothing to fix, or `null` —
   * done, pending or never reached.
   */
  fixSkipped: z.enum(['not_needed', 'nothing_to_fix']).nullable(),
  /** The trainer's explanation when it closed the fix without a version (`nothing_to_fix`). */
  fixExplanation: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  activeVersion: z.number().int().positive().nullable(),
  canDelete: z.boolean(),
});
export type TestRunView = z.infer<typeof TestRunViewSchema>;

/**
 * The summary of a test run in its trainer's history view, GET /agents/:agentId/history (design-trainer-dialog.md,
 * KD-9): the run's card in the feed reads it; every state is derived from the row, the pool and the trainer's history.
 */
export const TestRunSummarySchema = z.object({
  phase: TestRunPhaseSchema,
  status: TrainingStatusSchema,
  capped: z.boolean(),
  /** The subject of the pool's task in progress. */
  step: z.string().nullable(),
  agent: z
    .object({ id: IdSchema, name: z.string(), deleted: z.boolean() })
    .nullable(),
  /** One round per version of the run, in order; `passed` and `total` are `null` until the round is judged. */
  rounds: z.array(
    z.object({
      /** The call that started the round: `create_agent` for round 1, `propose_version` for the others. */
      startCallId: z.string(),
      passed: z.number().int().nonnegative().nullable(),
      total: z.number().int().nonnegative().nullable(),
      requested: z.boolean(),
    }),
  ),
  taken: z.object({ agentId: IdSchema, name: z.string() }).nullable(),
});
export type TestRunSummary = z.infer<typeof TestRunSummarySchema>;
