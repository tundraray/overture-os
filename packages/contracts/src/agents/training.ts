import { z } from 'zod';
import {
  DeepAgentContentSchema,
  IdSchema,
  ScriptSchema,
  StartableKindSchema,
} from './library';
import { SessionTaskStatusSchema } from './runtime';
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

/** The judge's verdict on one comparison pair, in terms of the versions (design-training.md, KD-6). */
export const VerdictSchema = z.enum([
  'proposed_better',
  'base_better',
  'equal',
  'not_compared',
]);
export type Verdict = z.infer<typeof VerdictSchema>;

/** One element of `trainings.comparisons`: a past task, its two replays and the verdict on them. */
export const ComparisonSchema = z.object({
  pastConversationId: z.uuid(),
  baseReplayId: z.uuid().nullable(),
  proposedReplayId: z.uuid().nullable(),
  verdict: VerdictSchema.nullable(),
  reason: z.string().nullable(),
  /** The judge's run on the pair once both replays finished (judge-agent KD-4); empty until it starts. */
  judgeRunId: z.uuid().nullable().default(null),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

/**
 * The outcome of a training round with a version, carried by the `notice` that sums it up (trainer-continue
 * design-server.md, KD-7): the proposed version's number and the number of pairs with each verdict.
 */
export const TrainingRoundSchema = z.object({
  version: z.number().int().positive(),
  proposedBetter: z.number().int().nonnegative(),
  baseBetter: z.number().int().nonnegative(),
  equal: z.number().int().nonnegative(),
  notCompared: z.number().int().nonnegative(),
});
export type TrainingRound = z.infer<typeof TrainingRoundSchema>;

/** Error codes of the training routes (design-training.md); also RECORD_NOT_FOUND and START_REFUSED. */
export const TrainingErrorCode = {
  TRAINING_FORBIDDEN: 'TRAINING_FORBIDDEN',
  SELF_LEARNING_OFF: 'SELF_LEARNING_OFF',
  TRAINING_RUNNING: 'TRAINING_RUNNING',
  TRAINING_NO_PAST_TASKS: 'TRAINING_NO_PAST_TASKS',
  TRAINING_NOT_FOUND: 'TRAINING_NOT_FOUND',
  TRAINING_NOT_ACTIVATABLE: 'TRAINING_NOT_ACTIVATABLE',
  TRAINING_BASE_CHANGED: 'TRAINING_BASE_CHANGED',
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
  running: z
    .object({
      id: z.uuid(),
      startedBy: z.string(),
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
      recommended: z.boolean().nullable(),
    })
    .nullable(),
});
export type TrainingState = z.infer<typeof TrainingStateSchema>;

/** The prompts, scripts and procedures of a version, side by side with the other on the result screen. */
const VersionTextsSchema = z.object({
  prompt: z.string(),
  subagents: z.array(z.object({ name: z.string(), prompt: z.string() })),
  scripts: z.array(ScriptSchema),
  procedures: DeepAgentContentSchema.shape.procedures,
});

/** A replay's numbers, counted on read; `conversationId` — `null` once the run's agent is deleted. */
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

/** Response of GET /api/library/:id/training/:trainingId (design-training.md, `TrainingView`), for its starter only (FR-15). */
export const TrainingViewSchema = z.object({
  agent: z.object({ id: z.uuid(), name: z.string() }),
  startedBy: z.string(),
  /** The start of the latest round; the training's start in round 1. */
  startedAt: z.iso.datetime(),
  /** The number of the latest round, from 1 (trainer-continue design-server.md, KD-4). */
  round: z.number().int().positive(),
  baseVersion: z.number().int().positive(),
  status: TrainingStatusSchema,
  failureReason: z.string().nullable(),
  cappedAt: z.iso.datetime().nullable(),
  spentUsd: z.number(),
  capUsd: z.number(),
  pool: PoolSchema,
  proposal: z.object({
    version: z.number().int().positive().nullable(),
    base: VersionTextsSchema.nullable(),
    proposed: VersionTextsSchema.nullable(),
    changes: z.string().nullable(),
    /** The trainer's explanation from its task's result when it proposed no version. */
    explanation: z.string().nullable(),
  }),
  comparisons: z.array(
    z.object({
      /** `null` also for a past task its owner deleted. */
      task: z.string().nullable(),
      verdict: VerdictSchema.nullable(),
      reason: z.string().nullable(),
      /** `null` — the replay did not start. */
      base: ReplaySchema.nullable(),
      proposed: ReplaySchema.nullable(),
    }),
  ),
  totals: z.object({
    base: ReplayNumbersSchema,
    proposed: ReplayNumbersSchema,
  }),
  /** `done` with a proposed version: wins > losses; otherwise `null`. */
  recommended: z.boolean().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  activeVersion: z.number().int().positive(),
  canActivate: z.boolean(),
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

/** Body of POST /api/test-runs/:testRunId/activate: the number of a version of the test run. */
export const ActivateTestRunBodySchema = z.object({
  version: z.number().int().positive(),
});
export type ActivateTestRunBody = z.infer<typeof ActivateTestRunBodySchema>;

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

/** A test's result in one round of the view: the verdict and the run's numbers. */
const TestResultSchema = ReplaySchema.extend({
  verdict: TestVerdictSchema.nullable(),
  reason: z.string().nullable(),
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
  /** `null` until the trainer creates the agent; `content` is version 1. */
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
      passed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      /** The trainer's explanation of the version; `null` in round 1. */
      changes: z.string().nullable(),
      texts: VersionTextsSchema,
      canActivate: z.boolean(),
      /** A round the user asked for after the summary. */
      requested: z.boolean(),
    }),
  ),
  /** What became of the automatic fix: not needed, nothing to fix, or `null` — done, pending or never reached. */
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
