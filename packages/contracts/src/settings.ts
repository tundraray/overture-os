import { z } from 'zod';
import { UpdateModelDefaultsBodySchema } from './access/access';
import {
  ThemeIdSchema,
  UpdateSignInSettingsBodySchema,
} from './access/identity';
import {
  INSTRUCTIONS_MAX_LENGTH,
  UpdateLibrarySettingsBodySchema,
} from './agents/library';
import {
  SelfLearningSettingsValueSchema,
  VectorStoreSettingsSchema,
} from './agents/memory';

/**
 * Settings of large tool results (tool-result-reading plan, R-5): the key `tool_result_settings` of `settings`.
 * Characters are JavaScript string characters; tokens are the platform's estimate of UTF-8 bytes.
 */

/** An MCP result longer than this many characters reaches the model as a wrapper with a preview. */
export const TOOL_RESULT_STORE_FROM_CHARS_MIN = 1_000;
export const TOOL_RESULT_STORE_FROM_CHARS_MAX = 1_000_000;
export const TOOL_RESULT_STORE_FROM_CHARS_DEFAULT = 50_000;

/** Characters of the preview in the wrapper. */
export const TOOL_RESULT_PREVIEW_CHARS_MIN = 200;
export const TOOL_RESULT_PREVIEW_CHARS_MAX = 20_000;
export const TOOL_RESULT_PREVIEW_CHARS_DEFAULT = 2_000;

/** Tokens of one page or one search answer; the minimum holds one line of 2 000 characters. */
export const TOOL_RESULT_READ_MAX_TOKENS_MIN = 2_000;
export const TOOL_RESULT_READ_MAX_TOKENS_MAX = 100_000;
export const TOOL_RESULT_READ_MAX_TOKENS_DEFAULT = 25_000;

const toolResultSettingsFields = {
  storeFromChars: z
    .number()
    .int()
    .min(TOOL_RESULT_STORE_FROM_CHARS_MIN)
    .max(TOOL_RESULT_STORE_FROM_CHARS_MAX),
  previewChars: z
    .number()
    .int()
    .min(TOOL_RESULT_PREVIEW_CHARS_MIN)
    .max(TOOL_RESULT_PREVIEW_CHARS_MAX),
  readMaxTokens: z
    .number()
    .int()
    .min(TOOL_RESULT_READ_MAX_TOKENS_MIN)
    .max(TOOL_RESULT_READ_MAX_TOKENS_MAX),
};

/** Body of PUT /api/admin/tool-results/settings: the preview is shorter than the threshold. */
export const UpdateToolResultSettingsBodySchema = z
  .strictObject(toolResultSettingsFields)
  .refine((body) => body.previewChars < body.storeFromChars, {
    path: ['previewChars'],
    message: 'previewChars must be less than storeFromChars',
  });
export type UpdateToolResultSettingsBody = z.infer<
  typeof UpdateToolResultSettingsBodySchema
>;

/** Response of GET/PUT /api/admin/tool-results/settings. `updatedAt: null` while the defaults stand. */
export const ToolResultSettingsSchema = z.object({
  ...toolResultSettingsFields,
  updatedAt: z.iso.datetime().nullable(),
});
export type ToolResultSettings = z.infer<typeof ToolResultSettingsSchema>;

/**
 * The keys of the `settings` table (data-model design-schema.md KD-3): one group of settings an administrator
 * changes with one form. A key is also the `objectType` of the group's `admin_change` audit record.
 */
export const SettingsKeySchema = z.enum([
  'sign_in_settings',
  'library_settings',
  'tool_result_settings',
  'model_defaults',
  'self_learning_settings',
  'organisation_instructions',
  'appearance_settings',
  'running_agents_settings',
  'file_settings',
  'web_push_keys',
  'nightly_review_state',
  'vector_store_settings',
]);
export type SettingsKey = z.infer<typeof SettingsKeySchema>;

/**
 * Body of PUT /api/admin/instructions and the value of `organisation_instructions` (agent-guidance
 * design-server.md): an empty text clears the instruction.
 */
export const UpdateOrganisationInstructionsBodySchema = z.object({
  text: z.string().max(INSTRUCTIONS_MAX_LENGTH),
});
export type UpdateOrganisationInstructionsBody = z.infer<
  typeof UpdateOrganisationInstructionsBodySchema
>;

/** Response of GET/PUT /api/admin/instructions. `updatedAt: null` while the default row stands. */
export const OrganisationInstructionsSchema =
  UpdateOrganisationInstructionsBodySchema.extend({
    updatedAt: z.iso.datetime().nullable(),
  });
export type OrganisationInstructions = z.infer<
  typeof OrganisationInstructionsSchema
>;

/**
 * Body of PUT /api/admin/appearance/settings and the value of `appearance_settings`: the organisation's theme
 * (theming design-preference.md, KD-2).
 */
export const UpdateAppearanceSettingsBodySchema = z.object({
  theme: ThemeIdSchema,
});
export type UpdateAppearanceSettingsBody = z.infer<
  typeof UpdateAppearanceSettingsBodySchema
>;

/** Response of GET/PUT /api/admin/appearance/settings. `updatedAt: null` while the default row stands. */
export const AppearanceSettingsSchema =
  UpdateAppearanceSettingsBodySchema.extend({
    updatedAt: z.iso.datetime().nullable(),
  });
export type AppearanceSettings = z.infer<typeof AppearanceSettingsSchema>;

/**
 * Body of PUT /api/admin/settings/running-agents and the value of `running_agents_settings` (turn-context KD-7): how
 * many agents of one user run at once; `0` — no limit. The claim of a step reads it.
 */
export const UpdateRunningAgentsSettingsBodySchema = z.strictObject({
  perUser: z.number().int().min(0),
});
export type UpdateRunningAgentsSettingsBody = z.infer<
  typeof UpdateRunningAgentsSettingsBodySchema
>;

/** Response of GET/PUT /api/admin/settings/running-agents. `updatedAt: null` while the default row stands. */
export const RunningAgentsSettingsSchema =
  UpdateRunningAgentsSettingsBodySchema.extend({
    updatedAt: z.iso.datetime().nullable(),
  });
export type RunningAgentsSettings = z.infer<typeof RunningAgentsSettingsSchema>;

/** Bytes in a megabyte of `file_settings.maxFileMb`: the unit the limit is set, checked and shown in. */
export const MEGABYTE = 1_048_576;

/** The largest file limit the admin may set: an upload goes through the web's `/api` proxy, whose body limit is 30 MB. */
export const MAX_FILE_MB_MAX = 25;

/**
 * Body of PUT /api/admin/files and the value of `file_settings` (conversation-files KD-3): the largest conversation
 * file in megabytes; the upload route and `save_file` read it on every write.
 */
export const UpdateFileSettingsBodySchema = z.strictObject({
  maxFileMb: z.number().int().min(1).max(MAX_FILE_MB_MAX),
});
export type UpdateFileSettingsBody = z.infer<
  typeof UpdateFileSettingsBodySchema
>;

/** Response of GET/PUT /api/admin/files. `updatedAt: null` while the default row stands. */
export const FileSettingsSchema = UpdateFileSettingsBodySchema.extend({
  updatedAt: z.iso.datetime().nullable(),
});
export type FileSettings = z.infer<typeof FileSettingsSchema>;

/**
 * The value of `web_push_keys` (attention-push KD-4): the platform's VAPID pair, URL-safe base64. The default row
 * holds both empty; the first one who needs the pair creates it. `privateKey` is a secret field name of the logger;
 * the key has no route.
 */
export const WebPushKeysSchema = z
  .strictObject({ publicKey: z.string(), privateKey: z.string() })
  .refine((keys) => (keys.publicKey === '') === (keys.privateKey === ''), {
    message: 'both VAPID keys are empty or both are set',
  });
export type WebPushKeys = z.infer<typeof WebPushKeysSchema>;

/**
 * The value of `nightly_review_state` (daily-learning KD-1): the start of the last nightly review, ISO 8601, `null`
 * before the first. Only the review's claim writes it, through `replaceIf`; the key has no route.
 */
export const NightlyReviewStateSchema = z.strictObject({
  lastStartedAt: z.iso.datetime().nullable(),
});
export type NightlyReviewState = z.infer<typeof NightlyReviewStateSchema>;

/** The schema of each key's value; a new key comes with its schema here and its default row in the migration. */
export const SETTINGS_VALUE_SCHEMAS = {
  sign_in_settings: UpdateSignInSettingsBodySchema,
  library_settings: UpdateLibrarySettingsBodySchema,
  tool_result_settings: UpdateToolResultSettingsBodySchema,
  model_defaults: UpdateModelDefaultsBodySchema,
  self_learning_settings: SelfLearningSettingsValueSchema,
  organisation_instructions: UpdateOrganisationInstructionsBodySchema,
  appearance_settings: UpdateAppearanceSettingsBodySchema,
  running_agents_settings: UpdateRunningAgentsSettingsBodySchema,
  file_settings: UpdateFileSettingsBodySchema,
  web_push_keys: WebPushKeysSchema,
  nightly_review_state: NightlyReviewStateSchema,
  vector_store_settings: VectorStoreSettingsSchema,
} satisfies Record<SettingsKey, z.ZodType>;

/** The value of a key as its schema gives it. */
export type SettingsValue<K extends SettingsKey> = z.infer<
  (typeof SETTINGS_VALUE_SCHEMAS)[K]
>;

/** The stored value of the key, parsed by its schema; throws on a value outside it — never a default. */
export function parseSettingsValue<K extends SettingsKey>(
  key: K,
  value: unknown,
): SettingsValue<K> {
  const parsed = SETTINGS_VALUE_SCHEMAS[key].safeParse(value);
  if (!parsed.success)
    throw new Error(
      `settings value of ${key} fails its schema: ${parsed.error.message}`,
    );
  return parsed.data as SettingsValue<K>;
}
