import { z } from 'zod';

import { AgentFailureReasonSchema } from '../agents/agents';
import {
  MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH,
  ModelProviderNameSchema,
  ProviderRefusalReasonSchema,
} from './model-providers';
import { ApiErrorSchema } from '../conversations/threads';

/**
 * Model catalogue, model defaults, grants and "My access" (design-access.md and design-core.md of
 * model-providers, Contract Definitions).
 */

export const MODEL_NAME_MAX_LENGTH = 80;
export const MODEL_DESCRIPTION_MAX_LENGTH = 500;
/** The most models one POST /api/admin/models adds. */
const CATALOG_MODELS_PER_CREATE_MAX = 1000;
export const EMBEDDING_DIMENSIONS_MIN = 1;
export const EMBEDDING_DIMENSIONS_MAX = 4096;

/** Error codes of the access part (`errorCode` of ApiErrorSchema). */
export const AccessErrorCode = {
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  MODEL_ID_TAKEN: 'MODEL_ID_TAKEN',
  MODEL_PROVIDER_INVALID: 'MODEL_PROVIDER_INVALID',
  MODEL_DEFAULT_INVALID: 'MODEL_DEFAULT_INVALID',
  GRANT_NOT_FOUND: 'GRANT_NOT_FOUND',
  GRANT_EXISTS: 'GRANT_EXISTS',
  GRANT_TARGET_UNKNOWN: 'GRANT_TARGET_UNKNOWN',
  GRANT_INVALID: 'GRANT_INVALID',
} as const;
export type AccessErrorCode =
  (typeof AccessErrorCode)[keyof typeof AccessErrorCode];

/** `reason` of a 422 GRANT_INVALID. */
export const GrantInvalidReasonSchema = z.enum([
  'deny_for_role',
  'quota_not_on_model_allow',
  'quota_out_of_range',
  'embedding_model',
]);
export type GrantInvalidReason = z.infer<typeof GrantInvalidReasonSchema>;

/** `reason` of a 422 MODEL_PROVIDER_INVALID on adding a catalogue model. */
export const ModelProviderInvalidReasonSchema = z.enum([
  'provider_unknown',
  'embeddings_not_supported',
]);
export type ModelProviderInvalidReason = z.infer<
  typeof ModelProviderInvalidReasonSchema
>;

/** `reason` of a 422 MODEL_DEFAULT_INVALID; `tools_not_supported` — a chat model that cannot call tools (model-catalogue KD-5). */
export const ModelDefaultInvalidReasonSchema = z.enum([
  'model_unknown',
  'not_chat',
  'not_embedding',
  'tools_not_supported',
]);
export type ModelDefaultInvalidReason = z.infer<
  typeof ModelDefaultInvalidReasonSchema
>;

/** `reason` of a 422 GRANT_TARGET_UNKNOWN. */
export const GrantTargetUnknownReasonSchema = z.enum(['model_unknown']);
export type GrantTargetUnknownReason = z.infer<
  typeof GrantTargetUnknownReasonSchema
>;

// ---------- Model catalogue ----------

/** The longest model id: a provider's model list is foreign data, and the id travels in paths and tool texts. */
const MODEL_ID_MAX_LENGTH = 200;

/**
 * Model ID `<provider>/<name at the provider>`, split at the first slash (ADR-0018). The name is
 * non-empty, has no whitespace or other control character and may hold slashes, as `local/Qwen/Qwen3-32B`.
 */
export const ModelIdSchema = z
  .string()
  .max(MODEL_ID_MAX_LENGTH)
  .refine((id) => {
    const slash = id.indexOf('/');
    return (
      slash > 0 &&
      ModelProviderNameSchema.safeParse(id.slice(0, slash)).success &&
      // oxlint-disable-next-line no-control-regex -- the C0 and C1 controls (Unicode Cc) as a range, as in the name patterns
      /^[^\s\u0000-\u001F\u007F-\u009F]+$/.test(id.slice(slash + 1))
    );
  }, 'expected <provider>/<model name>');

/** Provider of a valid model id: its part before the first slash. */
export function modelProvider(modelId: string): string {
  return modelId.slice(0, modelId.indexOf('/'));
}

export const ModelPurposeSchema = z.enum(['chat', 'embedding']);
export type ModelPurpose = z.infer<typeof ModelPurposeSchema>;

const ModelNameSchema = z.string().min(1).max(MODEL_NAME_MAX_LENGTH);

const UsdPerMTokSchema = z.number().nonnegative();

/** Dollars per million tokens. */
export const PriceRatesSchema = z.object({
  inputUsdPerMTok: UsdPerMTokSchema,
  outputUsdPerMTok: UsdPerMTokSchema,
  cacheWriteUsdPerMTok: UsdPerMTokSchema,
  cacheReadUsdPerMTok: UsdPerMTokSchema,
});
export type PriceRates = z.infer<typeof PriceRatesSchema>;
export type PriceField = keyof PriceRates;

/** The four price fields in the order of the catalogue's columns. */
export const PRICE_FIELDS = PriceRatesSchema.keyof().options;

/** A value for each price field, in the order of `PRICE_FIELDS`. */
export function priceRecord<T>(
  valueOf: (field: PriceField) => T,
): Record<PriceField, T> {
  // `fromEntries` loses the keys; `PRICE_FIELDS` names every field once.
  return Object.fromEntries(
    PRICE_FIELDS.map((field) => [field, valueOf(field)]),
  ) as Record<PriceField, T>;
}

/** The largest value of an int4 column. */
export const INT4_MAX = 2_147_483_647;

/** Prices that apply when the whole input of a call is above the threshold. */
export const LongContextSchema = z.object({
  aboveInputTokens: z.number().int().positive().max(INT4_MAX),
  prices: PriceRatesSchema,
});
export type LongContext = z.infer<typeof LongContextSchema>;

/** What the cost of a chat call is computed from: the prices and the long-context tier, `null` — one price. */
export interface ModelPrice {
  readonly prices: PriceRates;
  readonly longContext: LongContext | null;
}

/** `null` — one price. */
const LongContextFieldSchema = LongContextSchema.nullable();

/** Vector length of an embedding model; never changes. */
const DimensionsSchema = z
  .number()
  .int()
  .min(EMBEDDING_DIMENSIONS_MIN)
  .max(EMBEDDING_DIMENSIONS_MAX);

const chatModelFields = {
  id: ModelIdSchema,
  name: ModelNameSchema,
  purpose: z.literal(ModelPurposeSchema.enum.chat),
  prices: PriceRatesSchema,
  longContext: LongContextFieldSchema,
};

/**
 * The reasoning level of a conversation's calls, ascending (model-catalogue KD-1); `off` sends no reasoning setting.
 * The one platform set: the levels a model supports are the same values without `off`.
 */
export const ReasoningLevelSchema = z.enum([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);
export type ReasoningLevel = z.infer<typeof ReasoningLevelSchema>;

/** A reasoning level a model supports: a platform level other than `off` (model-catalogue KD-1). */
export const ModelReasoningLevelSchema = ReasoningLevelSchema.exclude(['off']);
export type ModelReasoningLevel = z.infer<typeof ModelReasoningLevelSchema>;

const levelRank = (level: ReasoningLevel): number =>
  ReasoningLevelSchema.options.indexOf(level);

/** The model levels among `values`, lowest first, each once; any other value is dropped. */
export function ascendingLevels(
  values: readonly unknown[],
): ModelReasoningLevel[] {
  return ModelReasoningLevelSchema.options.filter((level) =>
    values.includes(level),
  );
}

/**
 * The level a call goes on (model-catalogue runtime KD-1): `off` (no reasoning setting) for a model
 * without levels; the requested level when the model has it; else the nearest model level below it,
 * or the model's lowest level when none is below. `off` is below every level.
 */
export function sentReasoningLevel(
  requested: ReasoningLevel,
  levels: readonly ModelReasoningLevel[],
): ReasoningLevel {
  const sorted = ascendingLevels(levels);
  const lowest = sorted[0];
  if (lowest === undefined) return 'off';
  const below = sorted.filter(
    (level) => levelRank(level) <= levelRank(requested),
  );
  return below.at(-1) ?? lowest;
}

/**
 * The level a new conversation starts on (model-catalogue runtime KD-3): `medium` when the model has
 * it, else its lowest level; `off` for a model without levels.
 */
export function recommendedReasoningLevel(
  levels: readonly ModelReasoningLevel[],
): ReasoningLevel {
  if (levels.includes('medium')) return 'medium';
  return ascendingLevels(levels)[0] ?? 'off';
}

/** The levels a chat model supports, all different; empty — the model does not reason (model-catalogue KD-1). */
const ReasoningLevelsSchema = z
  .array(ModelReasoningLevelSchema)
  .refine((levels) => new Set(levels).size === levels.length, {
    message: 'levels must be different',
  });

/**
 * A token count of a chat model the catalogue holds: its context window (the agent's compaction threshold is taken
 * from it) or its longest answer; `null` — not set. An embedding model has no such fields.
 */
export const TokenCountSchema = z
  .number()
  .int()
  .positive()
  .max(INT4_MAX)
  .nullable();

/** The chat model can call tools (model-catalogue KD-5); `true` by default. */
const ToolCallingMarkSchema = z.boolean();

/** The chat model reads PDF files; `false` by default. */
const PdfInputMarkSchema = z.boolean();

/** The model's description for a user; `null` — none. */
const ModelDescriptionSchema = z
  .string()
  .min(1)
  .max(MODEL_DESCRIPTION_MAX_LENGTH)
  .nullable();

/** A main chat model: the user's menu shows it first (model-catalogue KD-6). */
const MainMarkSchema = z.boolean();

/** The model may be called; a disabled model is refused by the access verdict (model-catalogue KD-4). */
const EnabledMarkSchema = z.boolean();

/**
 * The model sees images: image bytes go into its calls (conversation-files design-server.md, KD-4); `false` by
 * default. An embedding model has no such field.
 */
const VisionMarkSchema = z.boolean();

const embeddingModelFields = {
  id: ModelIdSchema,
  name: ModelNameSchema,
  purpose: z.literal(ModelPurposeSchema.enum.embedding),
  inputUsdPerMTok: UsdPerMTokSchema,
  dimensions: DimensionsSchema,
};

/**
 * One model of POST /api/admin/models: the whole id, and the fields of the model's purpose. A new model is enabled
 * and not main.
 */
export const CreateCatalogModelBodySchema = z.discriminatedUnion('purpose', [
  z.object({
    ...chatModelFields,
    reasoningLevels: ReasoningLevelsSchema.optional(),
    vision: VisionMarkSchema.optional(),
    contextWindowTokens: TokenCountSchema.optional(),
    maxOutputTokens: TokenCountSchema.optional(),
    toolCalling: ToolCallingMarkSchema.optional(),
    pdfInput: PdfInputMarkSchema.optional(),
    description: ModelDescriptionSchema.optional(),
  }),
  z.object({
    ...embeddingModelFields,
    /**
     * Present only to refuse them: the embedding branch otherwise drops unknown keys silently (model-catalogue
     * AC-03.5, context-window AC-01.4).
     */
    reasoningLevels: z.never().optional(),
    vision: z.never().optional(),
    contextWindowTokens: z.never().optional(),
    maxOutputTokens: z.never().optional(),
    toolCalling: z.never().optional(),
    pdfInput: z.never().optional(),
    description: z.never().optional(),
    main: z.never().optional(),
  }),
]);
export type CreateCatalogModelBody = z.infer<
  typeof CreateCatalogModelBodySchema
>;

/**
 * Body of POST /api/admin/models: the models added in one transaction, all or none (model-catalogue KD-3). An
 * error names its model by the path `models.<index>.<field>`.
 */
export const CreateCatalogModelsBodySchema = z.object({
  models: z
    .array(CreateCatalogModelBodySchema)
    .min(1)
    .max(CATALOG_MODELS_PER_CREATE_MAX),
});
export type CreateCatalogModelsBody = z.infer<
  typeof CreateCatalogModelsBodySchema
>;

/** Row of GET /api/admin/models (by name); `provider` is the first part of the id. */
export const CatalogModelSchema = z.discriminatedUnion('purpose', [
  z.object({
    ...chatModelFields,
    /** Ascending. */
    reasoningLevels: z.array(ModelReasoningLevelSchema),
    vision: VisionMarkSchema,
    contextWindowTokens: TokenCountSchema,
    maxOutputTokens: TokenCountSchema,
    toolCalling: ToolCallingMarkSchema,
    pdfInput: PdfInputMarkSchema,
    description: ModelDescriptionSchema,
    main: MainMarkSchema,
    enabled: EnabledMarkSchema,
    provider: ModelProviderNameSchema,
  }),
  z.object({
    ...embeddingModelFields,
    enabled: EnabledMarkSchema,
    provider: ModelProviderNameSchema,
  }),
]);
export type CatalogModel = z.infer<typeof CatalogModelSchema>;
/** A chat row of the catalogue. */
export type ChatCatalogModel = Extract<CatalogModel, { purpose: 'chat' }>;

/** The chat fields of a model added without them: it calls tools, and nothing else is set. */
export const NEW_CHAT_MODEL_FIELDS: Readonly<
  Pick<
    ChatCatalogModel,
    | 'reasoningLevels'
    | 'vision'
    | 'contextWindowTokens'
    | 'maxOutputTokens'
    | 'toolCalling'
    | 'pdfInput'
    | 'description'
  >
> = {
  reasoningLevels: [],
  vision: false,
  contextWindowTokens: null,
  maxOutputTokens: null,
  toolCalling: true,
  pdfInput: false,
  description: null,
};

/**
 * Body of PATCH /api/admin/models/:id. The id and the purpose never change; a field of the other
 * purpose is rejected by the service, which reads the row's purpose.
 */
export const UpdateCatalogModelBodySchema = z
  .strictObject({
    name: ModelNameSchema.optional(),
    prices: PriceRatesSchema.optional(),
    longContext: LongContextFieldSchema.optional(),
    inputUsdPerMTok: UsdPerMTokSchema.optional(),
    reasoningLevels: ReasoningLevelsSchema.optional(),
    vision: VisionMarkSchema.optional(),
    /** `null` erases the window, absence keeps it. */
    contextWindowTokens: TokenCountSchema.optional(),
    /** `null` erases the limit, absence keeps it. */
    maxOutputTokens: TokenCountSchema.optional(),
    toolCalling: ToolCallingMarkSchema.optional(),
    pdfInput: PdfInputMarkSchema.optional(),
    /** `null` erases the description, absence keeps it. */
    description: ModelDescriptionSchema.optional(),
    main: MainMarkSchema.optional(),
    enabled: EnabledMarkSchema.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateCatalogModelBody = z.infer<
  typeof UpdateCatalogModelBodySchema
>;

/** A price the provider reported, in dollars per million tokens; `null` — not reported. */
const ReportedPriceSchema = UsdPerMTokSchema.nullable();

/**
 * One model of a provider's list (model-catalogue KD-2): what the provider reported, in the catalogue's fields. A
 * value it did not report is `null`; the marks and levels of a chat model are then those of a model added by hand
 * (`NEW_CHAT_MODEL_FIELDS`). An embedding model carries only its id and name.
 */
export const ProviderModelSchema = z.discriminatedUnion('purpose', [
  z.object({
    /** `<provider>/<name at the provider>`. */
    id: ModelIdSchema,
    purpose: z.literal(ModelPurposeSchema.enum.chat),
    name: ModelNameSchema.nullable(),
    contextWindowTokens: TokenCountSchema,
    maxOutputTokens: TokenCountSchema,
    /** Ascending; empty when the provider did not report levels. */
    reasoningLevels: z.array(ModelReasoningLevelSchema),
    toolCalling: ToolCallingMarkSchema,
    vision: VisionMarkSchema,
    pdfInput: PdfInputMarkSchema,
    description: ModelDescriptionSchema,
    prices: z.record(PriceRatesSchema.keyof(), ReportedPriceSchema),
    /** A catalogue model has this id. */
    inCatalogue: z.boolean(),
  }),
  z.object({
    id: ModelIdSchema,
    purpose: z.literal(ModelPurposeSchema.enum.embedding),
    name: ModelNameSchema.nullable(),
    inCatalogue: z.boolean(),
  }),
]);
export type ProviderModel = z.infer<typeof ProviderModelSchema>;

/**
 * Response of GET /api/admin/model-providers/:name/models. `works` — the models of every page, newest first when
 * the provider reports when each appeared, else in its order. A refusal is the check's: the provider's status and
 * text through the secret mask; a 2xx answer that is not a model list is `unreachable`.
 */
export const ProviderModelsLoadSchema = z.discriminatedUnion('result', [
  z.object({
    result: z.literal('works'),
    models: z.array(ProviderModelSchema),
  }),
  z.object({
    result: z.enum(['key_rejected', 'unreachable']),
    message: z.string().max(MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH),
  }),
]);
export type ProviderModelsLoad = z.infer<typeof ProviderModelsLoadSchema>;

// ---------- Model defaults ----------

/** Response of GET/PUT /api/admin/model-defaults; `updatedAt` and `updatedBy` are `null` until first set. */
export const ModelDefaultsSchema = z.object({
  /** `null` — not chosen. */
  chatModel: ModelIdSchema.nullable(),
  /** `null` — not chosen. */
  embeddingModel: ModelIdSchema.nullable(),
  updatedAt: z.iso.datetime().nullable(),
  updatedBy: z.uuid().nullable(),
});
export type ModelDefaults = z.infer<typeof ModelDefaultsSchema>;

/** Body of PUT /api/admin/model-defaults: each a catalogue model id of its purpose, or `null`. */
export const UpdateModelDefaultsBodySchema = z.object({
  chatModel: ModelIdSchema.nullable(),
  embeddingModel: ModelIdSchema.nullable(),
});
export type UpdateModelDefaultsBody = z.infer<
  typeof UpdateModelDefaultsBodySchema
>;

// ---------- Grants ----------

export const GrantEffectSchema = z.enum(['allow', 'deny']);
export type GrantEffect = z.infer<typeof GrantEffectSchema>;

/** `server_read`: the read tools of a server (access-levels KD-1). */
export const GrantTargetKindSchema = z.enum([
  'server',
  'server_read',
  'tool',
  'model',
]);
export type GrantTargetKind = z.infer<typeof GrantTargetKindSchema>;

const modelTarget = z.object({
  kind: z.literal('model'),
  model: ModelIdSchema,
});

/** Target of a grant as the admin sends it: only a model (access-levels KD-6; servers go by levels). */
export const GrantTargetBodySchema = modelTarget;
export type GrantTargetBody = z.infer<typeof GrantTargetBodySchema>;

/** Target of a grant in a response: the model with its catalogue name. */
export const GrantTargetSchema = modelTarget.extend({ modelName: z.string() });

export const GrantHolderSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('role'), id: z.uuid(), name: z.string() }),
  z.object({ kind: z.literal('user'), id: z.uuid() }),
]);
export type GrantHolder = z.infer<typeof GrantHolderSchema>;

/** Row of GET /api/admin/grants (by creation time). */
export const GrantSchema = z.object({
  id: z.uuid(),
  holder: GrantHolderSchema,
  effect: GrantEffectSchema,
  target: GrantTargetSchema,
  /** Only on an allow; `null` — no quota. */
  quotaUsd: z.number().nullable(),
  createdAt: z.iso.datetime(),
});
export type Grant = z.infer<typeof GrantSchema>;

/**
 * Quota of a grant body. No bounds here: a deny for a role, a quota not on a model allow and a
 * quota out of range are 422 GRANT_INVALID with a `reason` from the service, not the pipe's 400.
 */
const QuotaUsdBodySchema = z.number().nullable();

/** Body of POST /api/admin/grants: exactly one of `roleId` and `userId`. */
export const CreateGrantBodySchema = z
  .object({
    roleId: z.uuid().optional(),
    userId: z.uuid().optional(),
    effect: GrantEffectSchema,
    target: GrantTargetBodySchema,
    quotaUsd: QuotaUsdBodySchema.optional(),
  })
  .refine(
    (body) => (body.roleId === undefined) !== (body.userId === undefined),
    {
      message: 'exactly one of roleId and userId is required',
    },
  );
export type CreateGrantBody = z.infer<typeof CreateGrantBodySchema>;

/** Body of PATCH /api/admin/grants/:id; `null` removes the quota. */
export const UpdateGrantBodySchema = z.object({ quotaUsd: QuotaUsdBodySchema });
export type UpdateGrantBody = z.infer<typeof UpdateGrantBodySchema>;

// ---------- User: my access ----------

/**
 * Why a chat model may not be called now (`unavailableReason` of "My access"): its provider is not ready, or the
 * model is disabled (model-catalogue KD-4).
 */
export const ModelUnavailableReasonSchema = z.enum([
  ...ProviderRefusalReasonSchema.options,
  'model_disabled',
]);
export type ModelUnavailableReason = z.infer<
  typeof ModelUnavailableReasonSchema
>;

/** A chat model allowed to the user now, with this month's spend. */
export const MyModelSchema = z.object({
  model: ModelIdSchema,
  name: z.string(),
  /** `null` — the provider is ready. */
  unavailableReason: ModelUnavailableReasonSchema.nullable(),
  spentUsd: z.number(),
  /** `null` — no limit. */
  quotaUsd: z.number().nullable(),
  /** `null` — no limit; never below zero. */
  remainingUsd: z.number().nonnegative().nullable(),
  /** Spend is not below the quota. */
  exhausted: z.boolean(),
  /** The levels the model supports, ascending; empty — the model does not reason. */
  reasoningLevels: z.array(ModelReasoningLevelSchema),
  vision: VisionMarkSchema,
  toolCalling: ToolCallingMarkSchema,
  contextWindowTokens: TokenCountSchema,
  description: ModelDescriptionSchema,
  main: MainMarkSchema,
});
export type MyModel = z.infer<typeof MyModelSchema>;

/** Response of GET /api/access/models (chat models by name). */
export const MyModelsSchema = z.object({
  /** UTC month `YYYY-MM`, as in GET /spend. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  models: z.array(MyModelSchema),
  /**
   * The model a new conversation with the main agent starts on when its first message names none: the model of the
   * active version of the `chat` agent, else the default chat model; `null` — neither is set (turn-context KD-2).
   * Rights and the provider are not checked: the model may be missing from `models`.
   */
  startModel: z.string().min(1).nullable(),
});
export type MyModels = z.infer<typeof MyModelsSchema>;

// ---------- Model and reasoning of a conversation ----------

/** Body and response of PUT /api/threads/:threadId/model: the model and level of the conversation's next turn. */
export const ModelChoiceSchema = z.object({
  model: ModelIdSchema,
  reasoning: ReasoningLevelSchema,
});
export type ModelChoice = z.infer<typeof ModelChoiceSchema>;

/**
 * Why a model choice is refused (`reason` of 409 MODEL_REFUSED): the `AccessGate` verdict on the model, the
 * `unavailableReason` (`model_disabled` among them), or a level the model does not have (model-catalogue runtime KD-7).
 */
export const ModelRefusedReasonSchema = z.enum([
  ...AgentFailureReasonSchema.extract([
    'model_not_allowed',
    'no_models_allowed',
    'model_not_connected',
    'quota_exhausted',
    'owner_disabled',
    'tools_not_supported',
  ]).options,
  ...ModelUnavailableReasonSchema.options,
  'reasoning_not_supported',
]);
export type ModelRefusedReason = z.infer<typeof ModelRefusedReasonSchema>;

/** 409 MODEL_REFUSED of PUT /api/threads/:threadId/model and of a first message with a choice. */
export const ModelRefusedErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('MODEL_REFUSED'),
  reason: ModelRefusedReasonSchema,
});
export type ModelRefusedError = z.infer<typeof ModelRefusedErrorSchema>;
