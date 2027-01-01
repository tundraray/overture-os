import { z } from 'zod';

import { LanguageSchema } from '../access/identity';
import { ApiErrorSchema } from '../conversations/threads';

import {
  DeepAgentContentSchema,
  IdSchema,
  ScriptSchema,
  SkillContentSchema,
  StartableKindSchema,
} from './library';
import { TaskStatusSchema } from './runtime';

/** The trainer's tool that checks versions of its agent on tasks in the background. */
export const CHECK_VERSIONS_TOOL = 'check_versions';

/**
 * The trainer's own tools; `try_script` is `TRY_SCRIPT_TOOL`. `list_models` lists the chat models the trainer's owner
 * may use now, with prices and features.
 */
export const TRAINER_TOOLS = [
  'past_tasks',
  'read_past_task',
  'read_past_document',
  'agent_memory',
  'agent_definition',
  'propose_version',
  CHECK_VERSIONS_TOOL,
  'list_models',
] as const;

/**
 * Runs per run of its deep agent of a subagent the trainer creates (`create_agent`) or adds (`propose_version`): the
 * code's constant, no setting holds it.
 */
export const CREATED_SUBAGENT_MAX_RUNS = 3;

/** The chat's tool that starts the trainer of a test run as its sub-agent, offered for a message with `{ kind: 'trainer' }`. */
export const START_TRAINER_TOOL = 'start_trainer';

/** Decision kind of a `propose_plan` card: the user confirms the plan of the new agent, or refuses it with a comment. */
export const TRAINER_PLAN_CONFIRMATION = 'trainer.plan';
/** Decision kind of an `offer_agent` card: the user takes the offered agent, or refuses it with a comment. */
export const TRAINER_OFFER_CONFIRMATION = 'trainer.offer';

/** The tools only a trainer that creates a new agent has. */
export const TEST_RUN_TOOLS = [
  'library_overview',
  'offer_agent',
  'propose_plan',
  'create_agent',
  'activate_version',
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

/** The most criteria of one task of a check. */
const TASK_CRITERIA_MAX = 5;

/** What a good answer to a task must hold, the same for every version checked on it. */
export const CriteriaSchema = z
  .array(z.string().trim().min(1).max(TEST_TEXT_MAX_CHARS))
  .min(1)
  .max(TASK_CRITERIA_MAX);

/** Error codes of the training routes; also RECORD_NOT_FOUND and START_REFUSED. */
export const TrainingErrorCode = {
  TRAINING_FORBIDDEN: 'TRAINING_FORBIDDEN',
  SELF_LEARNING_OFF: 'SELF_LEARNING_OFF',
  TRAINING_RUNNING: 'TRAINING_RUNNING',
  TRAINING_NOT_FOUND: 'TRAINING_NOT_FOUND',
  TRAINING_NOT_ACTIVATABLE: 'TRAINING_NOT_ACTIVATABLE',
  TRAINING_SKILL_UNAVAILABLE: 'TRAINING_SKILL_UNAVAILABLE',
  TEST_RUN_RUNNING: 'TEST_RUN_RUNNING',
  TRAINER_NOT_ACCEPTING: 'TRAINER_NOT_ACCEPTING',
} as const;
export type TrainingErrorCode =
  (typeof TrainingErrorCode)[keyof typeof TrainingErrorCode];

/** The state of a training or of a check, from the status of its task. */
export const TrainingStatusSchema = z.enum([
  'running',
  'completed',
  'stopped',
  'failed',
]);
export type TrainingStatus = z.infer<typeof TrainingStatusSchema>;

/** Response of GET /api/library/:id/training: what the card needs. Without `canTrain` there is no training in it. */
export const TrainingStateSchema = z.object({
  canTrain: z.boolean(),
  /** The flag of the agent's active version. */
  selfLearning: z.boolean(),
  running: z
    .object({
      id: z.uuid(),
      startedAt: z.iso.datetime(),
      spentUsd: z.number(),
      startedByMe: z.boolean(),
    })
    .nullable(),
  lastFinished: z
    .object({
      id: z.uuid(),
      finishedAt: z.iso.datetime(),
      status: TrainingStatusSchema,
    })
    .nullable(),
});
export type TrainingState = z.infer<typeof TrainingStateSchema>;

const countSchema = z.number().int().nonnegative();

/**
 * A run's numbers, counted by code from the platform's records: how it ended, its time from its task's creation to its
 * end, the steps, calls and tokens of the run and every agent under it, the characters its tools returned, and the
 * user's re-asks (a run of a check has none).
 * `inputTokens` already holds the cache tokens; the cache is shown apart, never added to it.
 */
export const RunNumbersSchema = z.object({
  ending: TaskStatusSchema,
  durationMs: countSchema,
  steps: countSchema,
  modelCalls: countSchema,
  toolCalls: countSchema,
  toolResultChars: countSchema,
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

const versionNumberSchema = z.number().int().positive();

/** What the judge says of one criterion of one answer. */
export const CriterionAnswerSchema = z.enum(['met', 'not_met', 'unverifiable']);
export type CriterionAnswer = z.infer<typeof CriterionAnswerSchema>;

/**
 * The assessment of one answer. `assessed` — by the judge: the criteria of its task in order, the critical errors
 * outside them and the scores of the dimensions that apply to the task. `no_answer` — the run gave none, so it meets no
 * criterion. `failed` — the judge's assessment failed, so no criterion is verified.
 */
export const AssessmentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('assessed'),
    criteria: z.array(
      z.object({ answer: CriterionAnswerSchema, reason: z.string() }),
    ),
    critical: z.array(z.string()),
    scores: z.partialRecord(
      QualityDimensionSchema,
      z.number().int().min(0).max(4),
    ),
  }),
  z.object({ kind: z.literal('no_answer'), reason: z.string() }),
  z.object({ kind: z.literal('failed'), reason: z.string() }),
]);
export type Assessment = z.infer<typeof AssessmentSchema>;

/** One version on one task of a check: its run's conversation, the numbers of the run once it ends, the assessment. */
export const CheckAnswerSchema = z.object({
  runId: z.uuid().nullable(),
  numbers: RunNumbersSchema.nullable(),
  assessment: AssessmentSchema.nullable(),
});
export type CheckAnswer = z.infer<typeof CheckAnswerSchema>;

/**
 * One task of a check in `training_checks.tasks`: a past task by its conversation, or a test of the plan by its text.
 * `excluded` says why no version ran on it; `answers` go in the order of the check's versions, the compared one last.
 */
export const CheckTaskSchema = z.object({
  pastConversationId: z.uuid().nullable(),
  text: z.string().nullable(),
  criteria: z.array(z.string()),
  excluded: z.string().nullable(),
  judgeRunId: z.uuid().nullable(),
  answers: z.array(CheckAnswerSchema),
});
export type CheckTask = z.infer<typeof CheckTaskSchema>;

/** What a comparison counts: the criteria met, the critical errors, the numbers of the runs and the judge's scores. */
export const ComparisonKeySchema = z.enum([
  'criteria',
  'critical',
  'costUsd',
  'durationMs',
  'modelCalls',
  'toolCalls',
  'inputTokens',
  'outputTokens',
  'toolResultChars',
  'errors',
  ...QualityDimensionSchema.options,
]);
export type ComparisonKey = z.infer<typeof ComparisonKeySchema>;

/** One line of a comparison; without a version to compare with there is nothing but the version's own value. */
export const ComparisonRowSchema = z.object({
  key: ComparisonKeySchema,
  base: z.number().nullable(),
  version: z.number(),
  difference: z.number().nullable(),
  /** `null` — the sides are equal, or there is nothing to compare with. */
  change: z.enum(['gain', 'loss']).nullable(),
});
export type ComparisonRow = z.infer<typeof ComparisonRowSchema>;

/** A checked version against the version to compare with, over the tasks of the check that were not excluded. */
export const ComparisonSchema = z.object({
  version: versionNumberSchema,
  tasks: countSchema,
  criteriaTotal: countSchema,
  /** The criteria the judge could not check, on each side. */
  unverified: z.object({ base: countSchema.nullable(), version: countSchema }),
  rows: z.array(ComparisonRowSchema),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

/** The most characters of a training's goal. */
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
 * A preloaded skill of a version: the record, its name, the number and the content of the pinned version. What the
 * training wrote: `new` — a new draft record, `version` — a new version of an existing skill; `null` — neither.
 */
export const VersionSkillSchema = z.object({
  recordId: IdSchema,
  name: z.string(),
  version: z.number().int().positive(),
  draft: z.enum(['new', 'version']).nullable(),
  content: SkillContentSchema,
});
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

/** The judge's verdict on one test of a new agent, counted from the assessment of its answer. */
export const TestVerdictSchema = z.enum(['passed', 'failed', 'unchecked']);
export type TestVerdict = z.infer<typeof TestVerdictSchema>;

/** The plan of a new agent the user confirmed, in `trainings.plan`; the content of a `trainer.plan` card. */
export const TestRunPlanSchema = z.object({
  name: z.string(),
  description: z.string(),
  servers: z.array(z.string()),
  tests: z.array(z.object({ task: z.string(), criteria: z.array(z.string()) })),
});
export type TestRunPlan = z.infer<typeof TestRunPlanSchema>;

/** One activation by a training, in `trainings.activations`. */
export const ActivationSchema = z.object({
  versionId: z.uuid(),
  activatedAt: z.iso.datetime(),
});
export type Activation = z.infer<typeof ActivationSchema>;

/** What every view of a check carries; `id` is its agent's, the one a stop takes, `number` its place in the training. */
const checkFields = {
  id: z.uuid(),
  number: z.number().int().positive(),
  status: TrainingStatusSchema,
  versions: z.array(versionNumberSchema),
  compareWith: versionNumberSchema.nullable(),
  /** How far the check is; excluded tasks are not counted. */
  progress: z.object({
    runsEnded: countSchema,
    runs: countSchema,
    tasksAssessed: countSchema,
    tasks: countSchema,
  }),
};

/** One check of a training, whole. */
export const CheckViewSchema = z.object({
  ...checkFields,
  /** The tasks are not those of the check before it: their results are not one line of progress. */
  tasksChanged: z.boolean(),
  tasks: z.array(
    z.object({
      /** `null` — the past task is deleted or its project is closed to the user. */
      text: z.string().nullable(),
      excluded: z.string().nullable(),
      criteria: z.array(z.string()),
      /** One per version, the compared one last. */
      answers: z.array(
        z.object({
          version: versionNumberSchema,
          /** `null` — the run has not started. */
          conversationId: z.uuid().nullable(),
          numbers: RunNumbersSchema.nullable(),
          assessment: AssessmentSchema.nullable(),
          /** Only of a new agent's tests, once assessed. */
          verdict: TestVerdictSchema.nullable(),
        }),
      ),
    }),
  ),
  /** One per checked version; empty until the check completes. */
  comparisons: z.array(ComparisonSchema),
});
export type CheckView = z.infer<typeof CheckViewSchema>;

/** One check of a training for its card in the feed. */
export const CheckSummarySchema = z.object({
  ...checkFields,
  /** The `check_versions` call that started it. */
  callId: z.string(),
  /** Tests passed by each version of a completed check of a new agent; empty otherwise. */
  results: z.array(
    z.object({
      version: versionNumberSchema,
      passed: countSchema,
      total: countSchema,
    }),
  ),
});
export type CheckSummary = z.infer<typeof CheckSummarySchema>;

/**
 * Response of GET /api/trainings/:trainingId, for its starter only: the training of an existing agent, or of a new one
 * (`description` is what the chat asked to create).
 */
export const TrainingViewSchema = z.object({
  id: z.uuid(),
  startedAt: z.iso.datetime(),
  status: TrainingStatusSchema,
  failureReason: z.string().nullable(),
  /** The spend of the whole tree: the trainer, its checks and their judges. */
  spentUsd: z.number(),
  goal: z.string().nullable(),
  description: z.string().nullable(),
  /** `null` until the trainer creates the agent; `content` is its active version's. */
  agent: z
    .object({
      id: z.uuid(),
      name: z.string(),
      description: z.string(),
      deleted: z.boolean(),
      content: DeepAgentContentSchema,
    })
    .nullable(),
  activeVersion: versionNumberSchema.nullable(),
  /** The versions the training proposed or checked, by number. */
  versions: z.array(
    z.object({
      number: versionNumberSchema,
      /** `null` — not a version of a trainer. */
      hypothesis: HypothesisSchema.nullable(),
      texts: VersionTextsSchema,
      canActivate: z.boolean(),
      /** Its latest activation by this training. */
      activatedAt: z.iso.datetime().nullable(),
    }),
  ),
  checks: z.array(CheckViewSchema),
  /** The created agent may be deleted now. */
  canDelete: z.boolean(),
});
export type TrainingView = z.infer<typeof TrainingViewSchema>;

/** Response of POST /api/library/:id/training (201): the training's id, also its conversation's. */
export const TrainingStartedSchema = z.object({ trainingId: z.uuid() });
export type TrainingStarted = z.infer<typeof TrainingStartedSchema>;

/** Response of POST /api/trainings/:trainingId/activate. */
export const TrainingActivatedSchema = z.object({
  version: z.number().int().positive(),
});
export type TrainingActivated = z.infer<typeof TrainingActivatedSchema>;

/** 409 TEST_RUN_RUNNING: the conversation the user's unfinished test run is in, and its title. */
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

/** Body of the activation: the number of a checked version. */
export const ActivateVersionBodySchema = z.object({
  version: z.number().int().positive(),
});
export type ActivateVersionBody = z.infer<typeof ActivateVersionBodySchema>;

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

/** A run a check starts, or the check itself, as its description names it. */
export type TrainerRun =
  | { readonly kind: 'check'; readonly check: number }
  | { readonly kind: 'run'; readonly version: number; readonly task: number }
  | { readonly kind: 'judge'; readonly task: number };

/** The description a run of the trainer is stored with; the web shows it in the page's language. */
export function trainerRunDescription(run: TrainerRun): string {
  switch (run.kind) {
    case 'check':
      return `Check ${run.check}`;
    case 'run':
      return `Version ${run.version} on task ${run.task}`;
    case 'judge':
      return `Judge of task ${run.task}`;
  }
}

const TRAINER_RUN_DESCRIPTION =
  /^(?:Check (\d+)|Version (\d+) on task (\d+)|Judge of task (\d+))$/;

/** The run of the trainer a description names; `null` for any other description. */
export function trainerRunOf(description: string): TrainerRun | null {
  const [, check, version, task, judged] =
    TRAINER_RUN_DESCRIPTION.exec(description) ?? [];

  if (check !== undefined) return { kind: 'check', check: Number(check) };
  if (judged !== undefined) return { kind: 'judge', task: Number(judged) };

  return version === undefined
    ? null
    : { kind: 'run', version: Number(version), task: Number(task) };
}

/**
 * Why a trainer takes no message now: the reason of 409 `TRAINER_NOT_ACCEPTING`; none — it takes one. `test_run` — the
 * trainer of a test run never does: the user answers its cards.
 */
export const TrainerClosedReasonSchema = z.enum(['agent_deleted', 'test_run']);
export type TrainerClosedReason = z.infer<typeof TrainerClosedReasonSchema>;
