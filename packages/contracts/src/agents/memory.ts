import { z } from 'zod';
import { ASSESSED_TASKS_MIN } from './training';

import { INT4_MAX } from '../access/access';
import { ApiKeySchema, BaseUrlSchema } from '../access/model-providers';

/** The memory tool that finds records by the meaning of a question. */
export const SEARCH_MEMORY_TOOL = 'search_memory';

/** Model tools of a run with memory. Three places read the first three by position: a new name goes last. */
export const MEMORY_TOOLS = [
  'remember',
  'read_memory',
  'forget',
  SEARCH_MEMORY_TOOL,
] as const;

/** The nightly review's tool that reads one run of its list (daily-learning design-core.md, KD-7). */
export const READ_RUN_TOOL = 'read_run';

/** What a version of a memory record did to it (memory-hygiene KD-1); only `deleted` has no text. */
export const MemoryVersionKindSchema = z.enum([
  'created',
  'changed',
  'deleted',
  'reverted',
]);
export type MemoryVersionKind = z.infer<typeof MemoryVersionKindSchema>;

/** A version number of a memory record: from 1 without gaps, within the int4 column. */
export const MemoryVersionNumberSchema = z.number().int().min(1).max(INT4_MAX);

/**
 * A memory record as the memory screens show it. `text` of a deleted record is the text of its last version
 * with text; `updatedAt` is the time of the current version, a deletion included.
 */
export const MemoryRecordViewSchema = z.object({
  id: z.uuid(),
  description: z.string(),
  text: z.string(),
  /** Deleted by the agent; comes back from its history. */
  deleted: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type MemoryRecordView = z.infer<typeof MemoryRecordViewSchema>;

/** A version of a memory record in its history. */
export const MemoryVersionViewSchema = z.object({
  version: MemoryVersionNumberSchema,
  kind: MemoryVersionKindSchema,
  /** `null` for `deleted`. */
  text: z.string().nullable(),
  changedAt: z.iso.datetime(),
  /** `null` — the agent made it; otherwise the person's name, or their email without a name (KD-6). */
  changedBy: z.string().nullable(),
});
export type MemoryVersionView = z.infer<typeof MemoryVersionViewSchema>;

/** Response of the history and revert routes of a memory record: its versions, newest (current) first. */
export const MemoryHistoryViewSchema = z.object({
  description: z.string(),
  versions: z.array(MemoryVersionViewSchema),
});
export type MemoryHistoryView = z.infer<typeof MemoryHistoryViewSchema>;

/** Body of POST .../memory/:memoryId/revert (KD-7). */
export const RevertMemoryBodySchema = z.strictObject({
  /** The version whose text comes back. */
  version: MemoryVersionNumberSchema,
  /** The current version the person saw on top of the history. */
  expectedVersion: MemoryVersionNumberSchema,
});
export type RevertMemoryBody = z.infer<typeof RevertMemoryBodySchema>;

/** Response of GET /api/library/:id/memory: the agent's records, most recently changed first. */
export const AgentMemoryViewSchema = z.object({
  selfLearning: z.boolean(),
  records: z.array(MemoryRecordViewSchema),
});
export type AgentMemoryView = z.infer<typeof AgentMemoryViewSchema>;

/** Response of GET /api/memory: the signed-in user's records, most recently changed first. */
export const MyMemoryViewSchema = z.object({
  records: z.array(MemoryRecordViewSchema),
});
export type MyMemoryView = z.infer<typeof MyMemoryViewSchema>;

/** Estimated tokens of the memory index in the step prompt (KD-6). */
export const MEMORY_INDEX_TOKENS_MIN = 200;
export const MEMORY_INDEX_TOKENS_MAX = 20_000;
export const MEMORY_INDEX_TOKENS_DEFAULT = 2_000;

/** Cap of one training's spend in dollars, taken at its start (design-training.md, Runtime settings). */
export const TRAINING_CAP_USD_MIN = 0.1;
export const TRAINING_CAP_USD_MAX = 100;
export const TRAINING_CAP_USD_DEFAULT = 2;

/** Limits of a training round's attempts and past tasks, and of the judge's 0–4 quality scale. */
export const TRAINING_ATTEMPTS_MIN = 1;
export const TRAINING_ATTEMPTS_MAX = 5;
export const TRAINING_PAST_TASKS_MAX = 10;
export const QUALITY_SCORE_MIN = 0;
export const QUALITY_SCORE_MAX = 4;

const selfLearningSettingsFields = {
  memoryIndexTokens: z
    .number()
    .int()
    .min(MEMORY_INDEX_TOKENS_MIN)
    .max(MEMORY_INDEX_TOKENS_MAX),
  trainingCapUsd: z
    .number()
    .min(TRAINING_CAP_USD_MIN)
    .max(TRAINING_CAP_USD_MAX),
  /** The nightly review of runs into the users' memory (daily-learning KD-2): off by default. */
  nightlyReview: z.boolean(),
  /** The most attempts of a training round. */
  trainingAttempts: z
    .number()
    .int()
    .min(TRAINING_ATTEMPTS_MIN)
    .max(TRAINING_ATTEMPTS_MAX),
  /** The past tasks of a training round; never fewer than an attempt's check needs. */
  trainingPastTasks: z
    .number()
    .int()
    .min(ASSESSED_TASKS_MIN)
    .max(TRAINING_PAST_TASKS_MAX),
  /** The quality an answer passes with, on the judge's scale. */
  qualityThreshold: z.number().min(QUALITY_SCORE_MIN).max(QUALITY_SCORE_MAX),
  /** How far an attempt's quality may fall below its base's and still pass. */
  qualityDrop: z.number().min(QUALITY_SCORE_MIN).max(QUALITY_SCORE_MAX),
};

/** The value of the key `self_learning_settings` of `settings`. */
export const SelfLearningSettingsValueSchema = z.strictObject(
  selfLearningSettingsFields,
);

/** Where the vectors of memory records are kept: one store per installation. */
export const VectorStoreKindSchema = z.enum(['postgres', 'qdrant']);
export type VectorStoreKind = z.infer<typeof VectorStoreKindSchema>;

/**
 * The value of the key `vector_store_settings` of `settings`. `qdrant` is `null` until Qdrant is set for the first
 * time and stays after a return to Postgres; `apiKey` is a secret that only the code calling Qdrant reads.
 */
export const VectorStoreSettingsSchema = z
  .strictObject({
    store: VectorStoreKindSchema,
    qdrant: z
      .strictObject({ url: BaseUrlSchema, apiKey: ApiKeySchema.nullable() })
      .nullable(),
  })
  .refine((value) => value.store !== 'qdrant' || value.qdrant !== null, {
    path: ['qdrant'],
    message: 'qdrant is required when store is qdrant',
  });
export type VectorStoreSettings = z.infer<typeof VectorStoreSettingsSchema>;

/**
 * The vector store in the body of PUT /api/admin/self-learning/settings. Postgres carries only the choice, the saved
 * Qdrant address and key stay. Qdrant carries the address; no `apiKey` keeps the saved key, `null` removes it.
 */
export const VectorStoreBodySchema = z.discriminatedUnion('store', [
  z.strictObject({ store: z.literal(VectorStoreKindSchema.enum.postgres) }),
  z.strictObject({
    store: z.literal(VectorStoreKindSchema.enum.qdrant),
    qdrant: z.strictObject({
      url: BaseUrlSchema,
      apiKey: ApiKeySchema.nullable().optional(),
    }),
  }),
]);
export type VectorStoreBody = z.infer<typeof VectorStoreBodySchema>;

/** The vector store as the admin sees it: no key value, only whether it is set and its last four characters. */
export const VectorStoreViewSchema = z.object({
  store: VectorStoreKindSchema,
  qdrant: z
    .object({
      url: BaseUrlSchema,
      apiKeySet: z.boolean(),
      apiKeyLast4: z.string().nullable(),
    })
    .nullable(),
});
export type VectorStoreView = z.infer<typeof VectorStoreViewSchema>;

/** Body of PUT /api/admin/self-learning/settings: the self-learning settings and the vector store. */
export const UpdateSelfLearningSettingsBodySchema = z.strictObject({
  ...selfLearningSettingsFields,
  vectorStore: VectorStoreBodySchema,
});
export type UpdateSelfLearningSettingsBody = z.infer<
  typeof UpdateSelfLearningSettingsBodySchema
>;

/**
 * Response of GET/PUT /api/admin/self-learning/settings. `lastReviewStartedAt` — the start of the last nightly review
 * from the key `nightly_review_state`, `null` before the first; `updatedAt: null` while the defaults stand.
 */
export const SelfLearningSettingsSchema = z.object({
  ...selfLearningSettingsFields,
  lastReviewStartedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  vectorStore: VectorStoreViewSchema,
});
export type SelfLearningSettings = z.infer<typeof SelfLearningSettingsSchema>;

/** Response of POST /api/admin/self-learning/review: the start of the review it began (daily-learning KD-3). */
export const NightlyReviewStartedSchema = z.object({
  startedAt: z.iso.datetime(),
});
export type NightlyReviewStarted = z.infer<typeof NightlyReviewStartedSchema>;
