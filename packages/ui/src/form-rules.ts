import {
  ASSESSED_TASKS_MIN,
  QUALITY_SCORE_MAX,
  QUALITY_SCORE_MIN,
  TRAINING_ATTEMPTS_MAX,
  TRAINING_ATTEMPTS_MIN,
  TRAINING_PAST_TASKS_MAX,
  ABSOLUTE_MINUTES_MAX,
  ABSOLUTE_MINUTES_MIN,
  EMBEDDING_DIMENSIONS_MAX,
  EMBEDDING_DIMENSIONS_MIN,
  IDLE_MINUTES_MAX,
  IDLE_MINUTES_MIN,
  isHttpsOrLocalhost,
  McpServerNameSchema,
  MEMORY_INDEX_TOKENS_MAX,
  MEMORY_INDEX_TOKENS_MIN,
  MODEL_PROVIDER_API_KEY_MAX_LENGTH,
  MODEL_PROVIDER_API_KEY_MIN_LENGTH,
  MODEL_PROVIDER_NAME_MAX_LENGTH,
  ModelIdSchema,
  MAX_FILE_MB_MAX,
  MCP_SERVER_NOTE_MAX_LENGTH,
  ModelProviderNameSchema,
  PROVIDER_NAME_MAX_LENGTH,
  RECORD_MAX_TURNS_MAX,
  RECORD_MAX_TURNS_MIN,
  TOOL_RESULT_PREVIEW_CHARS_MAX,
  TOOL_RESULT_PREVIEW_CHARS_MIN,
  TOOL_RESULT_READ_MAX_TOKENS_MAX,
  TOOL_RESULT_READ_MAX_TOKENS_MIN,
  TOOL_RESULT_STORE_FROM_CHARS_MAX,
  TOOL_RESULT_STORE_FROM_CHARS_MIN,
  TRAINING_CAP_USD_MAX,
  TRAINING_CAP_USD_MIN,
  UpdateToolResultSettingsBodySchema,
  type McpServerMode,
  type ModelPurpose,
  type ModelReasoningLevel,
  PRICE_FIELDS,
  type PriceField,
  type UpdateToolResultSettingsBody,
  type VectorStoreKind,
} from '@overture-os/contracts';
import type { enErrors } from './translations';
import type { Formatter } from './formats';
import type { ErrorsTranslator } from './translators';

/**
 * Field rules of the panel's forms (design-admin.md, KD-5): one pure function per form, checked on submit.
 * Each returns the errors of its fields as keys of the `errors` catalogue's `admin.field`; an empty object lets
 * the form send. `fieldErrorText` reads a key as the text the field shows.
 */

/** A field error: the key of its message under `admin.field` of the `errors` catalogue. */
export type FieldRuleKey = keyof (typeof enErrors)['admin']['field'];

export type FieldErrors<Field extends string> = Partial<
  Record<Field, FieldRuleKey>
>;

/**
 * The bounds the field messages name, from `contracts`. Passed as text, so a bound reads as the server writes it
 * («1000», not a grouped «1 000»).
 */
const FIELD_RULE_VALUES = {
  maxTurnsMin: String(RECORD_MAX_TURNS_MIN),
  maxTurnsMax: String(RECORD_MAX_TURNS_MAX),
  memoryIndexMin: String(MEMORY_INDEX_TOKENS_MIN),
  memoryIndexMax: String(MEMORY_INDEX_TOKENS_MAX),
  storeFromMin: String(TOOL_RESULT_STORE_FROM_CHARS_MIN),
  storeFromMax: String(TOOL_RESULT_STORE_FROM_CHARS_MAX),
  previewMin: String(TOOL_RESULT_PREVIEW_CHARS_MIN),
  previewMax: String(TOOL_RESULT_PREVIEW_CHARS_MAX),
  readMaxMin: String(TOOL_RESULT_READ_MAX_TOKENS_MIN),
  readMaxMax: String(TOOL_RESULT_READ_MAX_TOKENS_MAX),
  providerNameMax: String(MODEL_PROVIDER_NAME_MAX_LENGTH),
  apiKeyMin: String(MODEL_PROVIDER_API_KEY_MIN_LENGTH),
  apiKeyMax: String(MODEL_PROVIDER_API_KEY_MAX_LENGTH),
  maxFileMbMax: String(MAX_FILE_MB_MAX),
  attemptsMin: String(TRAINING_ATTEMPTS_MIN),
  attemptsMax: String(TRAINING_ATTEMPTS_MAX),
  pastTasksMin: String(ASSESSED_TASKS_MIN),
  pastTasksMax: String(TRAINING_PAST_TASKS_MAX),
  qualityMin: String(QUALITY_SCORE_MIN),
  qualityMax: String(QUALITY_SCORE_MAX),
  serverNoteMax: String(MCP_SERVER_NOTE_MAX_LENGTH),
} as const;

/** The text of a field error in the page's language. */
export const fieldErrorText = (
  t: ErrorsTranslator,
  key: FieldRuleKey,
): string => t(`admin.field.${key}`, FIELD_RULE_VALUES);

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 256;
const MODEL_NAME_MAX_LENGTH = 80;
const SHARED_TOKEN_MAX_LENGTH = 4096;
const QUOTA_MIN_USD = 0.01;
const QUOTA_MAX_USD = 1_000_000;
const QUOTA_MAX_DECIMALS = 2;
const MINUTES_PER_HOUR = 60;
/** MC-33: idle hours go in steps of 0,25 hour. */
const IDLE_STEP_MINUTES = 15;

type Decimal = { value: number; decimals: number };

/**
 * A number as typed: digits with an optional comma or dot fraction; spaces between digit groups are dropped
 * (`\s` also matches the no-break spaces of a pasted formatted number).
 */
function readDecimal(text: string): Decimal | null {
  const compact = text.replace(/\s/g, '');
  const match = /^(-?\d+)(?:[.,](\d+))?$/.exec(compact);
  if (match === null) return null;
  const [, whole, fraction = ''] = match;
  // Built from the typed digits, so «0,29» is exactly the literal 0.29.
  return {
    value: Number(fraction === '' ? whole : `${whole}.${fraction}`),
    decimals: fraction.length,
  };
}

/** «0,29» and «0.29» → 0.29; anything that is not a number → `null`. */
export function parseDecimal(text: string): number | null {
  return readDecimal(text)?.value ?? null;
}

const isBlank = (text: string): boolean => text.trim() === '';

/**
 * A whole number greater than zero, its digits optionally grouped by three with one kind of separator — a space,
 * a comma or a dot — as a provider's page prints it: «200 000», «200,000» and «200.000» → 200000. Anything else,
 * a fraction included, → `null`. Unlike `parseDecimal`, a comma here never starts a fraction.
 */
export function parseGroupedInteger(text: string): number | null {
  const match = /^\d+$|^\d{1,3}([\s,.])\d{3}(?:\1\d{3})*$/.exec(text.trim());
  if (match === null) return null;
  const value = Number(match[0].replace(/\D/g, ''));
  return value > 0 ? value : null;
}

/** Length in characters as a person counts them (code points), the way the server checks a password. */
const lengthOf = (text: string): number => Array.from(text).length;

/** A full address with a scheme and a host. */
function parseUrl(text: string): URL | null {
  try {
    const url = new URL(text.trim());
    return url.host === '' ? null : url;
  } catch {
    return null; // not an address: the field shows its error
  }
}

/** `https`, or `http` on `localhost` only (plan Notes 5): the rule of a server address and an issuer. */
function isSecureUrl(text: string): boolean {
  const url = parseUrl(text);
  return url !== null && isHttpsOrLocalhost(url);
}

/** A full `http` or `https` address: the rule of an outside system's API address. */
function isHttpUrl(text: string): boolean {
  const protocol = parseUrl(text)?.protocol;
  return protocol === 'http:' || protocol === 'https:';
}

/** An outside system's key as typed: empty — not sent, otherwise within the contract's length. */
const isApiKeyLength = (apiKey: string): boolean =>
  apiKey === '' ||
  (apiKey.length >= MODEL_PROVIDER_API_KEY_MIN_LENGTH &&
    apiKey.length <= MODEL_PROVIDER_API_KEY_MAX_LENGTH);

const isPasswordLength = (password: string): boolean =>
  lengthOf(password) >= PASSWORD_MIN_LENGTH &&
  lengthOf(password) <= PASSWORD_MAX_LENGTH;

// ---------- Accounts (AD-16, MC-22, MC-23) ----------

export type AccountValues = {
  login: string;
  name: string;
  email: string;
  password: string;
};

export function accountRules({
  login,
  name,
  email,
  password,
}: AccountValues): FieldErrors<keyof AccountValues> {
  const errors: FieldErrors<keyof AccountValues> = {};
  if (isBlank(login)) errors.login = 'loginRequired';
  if (isBlank(name)) errors.name = 'nameRequired';
  if (isBlank(email)) errors.email = 'emailRequired';
  if (!isPasswordLength(password)) errors.password = 'passwordLength';
  return errors;
}

export function passwordResetRules({
  password,
}: {
  password: string;
}): FieldErrors<'password'> {
  return isPasswordLength(password) ? {} : { password: 'passwordLength' };
}

// ---------- Roles and providers (MC-26, MC-27) ----------

/**
 * MC-26 has a text only for an empty name; the field's `maxLength` (`ROLE_NAME_MAX_LENGTH`) keeps the
 * name within the server's bound.
 */
export function roleNameRules({ name }: { name: string }): FieldErrors<'name'> {
  return isBlank(name) ? { name: 'roleNameRequired' } : {};
}

/** `issuer` is the field of an `oidc` provider; `google` has none. */
export function providerRules({
  name,
  issuer,
}: {
  name: string;
  issuer?: string;
}): FieldErrors<'name' | 'issuer'> {
  const errors: FieldErrors<'name' | 'issuer'> = {};
  const length = lengthOf(name.trim());
  if (length < 1 || length > PROVIDER_NAME_MAX_LENGTH)
    errors.name = 'providerNameLength';
  if (issuer !== undefined && !isSecureUrl(issuer)) errors.issuer = 'fullUrl';
  return errors;
}

// ---------- Sign-in settings (AD-14, MC-33, DC-7) ----------

/** Hours as typed → minutes the server stores (×60): «0,25» → 15; not a number → `null`. */
export function hoursToMinutes(text: string): number | null {
  const hours = parseDecimal(text);
  return hours === null ? null : hours * MINUTES_PER_HOUR;
}

/** Minutes the server stores → hours the field shows, the page's decimal mark, no grouping: 480 → «8», 15 → «0,25» on `ru`. */
export function minutesToHours(format: Formatter, minutes: number): string {
  return format.number(minutes / MINUTES_PER_HOUR, {
    useGrouping: false,
    maximumFractionDigits: 2,
  });
}

export type SignInSettingsValues = {
  publicUrl: string;
  idleHours: string;
  absoluteHours: string;
};

export function signInSettingsRules({
  publicUrl,
  idleHours,
  absoluteHours,
}: SignInSettingsValues): FieldErrors<keyof SignInSettingsValues> {
  const errors: FieldErrors<keyof SignInSettingsValues> = {};
  // AD-14: the field checks only a full address with a scheme; the server checks the scheme.
  if (parseUrl(publicUrl) === null) errors.publicUrl = 'fullUrl';

  const idleMinutes = hoursToMinutes(idleHours);
  const idleValid =
    idleMinutes !== null &&
    idleMinutes % IDLE_STEP_MINUTES === 0 &&
    idleMinutes >= IDLE_MINUTES_MIN &&
    idleMinutes <= IDLE_MINUTES_MAX;
  if (!idleValid) errors.idleHours = 'idleHours';

  const absolute = parseDecimal(absoluteHours);
  const absoluteMinutes =
    absolute === null ? Number.NaN : absolute * MINUTES_PER_HOUR;
  if (
    absolute === null ||
    !Number.isInteger(absolute) ||
    absoluteMinutes < ABSOLUTE_MINUTES_MIN ||
    absoluteMinutes > ABSOLUTE_MINUTES_MAX
  ) {
    errors.absoluteHours = 'absoluteHours';
  } else if (idleValid && absoluteMinutes < idleMinutes) {
    errors.absoluteHours = 'absoluteBelowIdle';
  }
  return errors;
}

// ---------- Library settings ----------

/** "Step limit for a new record": a whole number within the contract's bounds of a record's "Maximum steps". */
export function librarySettingsRules({
  defaultMaxTurns,
}: {
  defaultMaxTurns: string;
}): FieldErrors<'defaultMaxTurns'> {
  const turns = parseDecimal(defaultMaxTurns);
  const valid =
    turns !== null &&
    Number.isInteger(turns) &&
    turns >= RECORD_MAX_TURNS_MIN &&
    turns <= RECORD_MAX_TURNS_MAX;
  return valid ? {} : { defaultMaxTurns: 'defaultMaxTurns' };
}

// ---------- Running agents (turn-context TC-07, MC-10) ----------

/** "Agents working at once per user": a whole number, `0` — no limit. */
export function runningAgentsSettingsRules({
  perUser,
}: {
  perUser: string;
}): FieldErrors<'perUser'> {
  const limit = parseDecimal(perUser);
  const valid = limit !== null && Number.isInteger(limit) && limit >= 0;
  return valid ? {} : { perUser: 'runningAgentsPerUser' };
}

// ---------- Conversation files (conversation-files CF-10, MC-11) ----------

/** "Largest file size, MB": a whole number from 1 to `MAX_FILE_MB_MAX`; the parsed limit when it holds. */
export function fileSettingsRules({
  maxFileMb,
}: {
  maxFileMb: string;
}):
  | { ok: true; maxFileMb: number }
  | { ok: false; errors: FieldErrors<'maxFileMb'> } {
  const limit = parseDecimal(maxFileMb);
  return limit !== null &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= MAX_FILE_MB_MAX
    ? { ok: true, maxFileMb: limit }
    : { ok: false, errors: { maxFileMb: 'maxFileMb' } };
}

// ---------- Self-learning settings (self-learning AS-01, MC-8) ----------

export type SelfLearningSettingsValues = {
  memoryIndexTokens: string;
  trainingCapUsd: string;
  nightlyReview: boolean;
  trainingAttempts: string;
  trainingPastTasks: string;
  qualityThreshold: string;
  qualityDrop: string;
  vectorStore: VectorStoreKind;
  /** Read only while Qdrant is chosen. */
  qdrantUrl: string;
  /** `SecretField`: `undefined` — nothing typed, `''` — a replacement started and still empty. */
  qdrantApiKey: string | undefined;
};

const isWholeIn = (value: number | null, min: number, max: number): boolean =>
  value !== null && Number.isInteger(value) && value >= min && value <= max;

const isQualityScore = (text: string): boolean => {
  const score = parseDecimal(text);
  return (
    score !== null && score >= QUALITY_SCORE_MIN && score <= QUALITY_SCORE_MAX
  );
};

/**
 * The memory index size and the training's attempts and past tasks — whole numbers, the spend cap — a sum, the
 * quality threshold and drop — numbers on the judge's scale; all within the contract's bounds. Fewer past tasks
 * than an attempt's check needs get their own message. Qdrant needs a full address, and a typed key has the length
 * of a provider's key; Postgres checks neither.
 */
export function selfLearningSettingsRules({
  memoryIndexTokens,
  trainingCapUsd,
  trainingAttempts,
  trainingPastTasks,
  qualityThreshold,
  qualityDrop,
  vectorStore,
  qdrantUrl,
  qdrantApiKey = '',
}: SelfLearningSettingsValues): FieldErrors<keyof SelfLearningSettingsValues> {
  const errors: FieldErrors<keyof SelfLearningSettingsValues> = {};
  const tokens = parseDecimal(memoryIndexTokens);
  if (
    tokens === null ||
    !Number.isInteger(tokens) ||
    tokens < MEMORY_INDEX_TOKENS_MIN ||
    tokens > MEMORY_INDEX_TOKENS_MAX
  )
    errors.memoryIndexTokens = 'memoryIndexTokens';
  const cap = parseDecimal(trainingCapUsd);
  if (cap === null || cap < TRAINING_CAP_USD_MIN || cap > TRAINING_CAP_USD_MAX)
    errors.trainingCapUsd = 'trainingCapUsd';
  if (
    !isWholeIn(
      parseDecimal(trainingAttempts),
      TRAINING_ATTEMPTS_MIN,
      TRAINING_ATTEMPTS_MAX,
    )
  )
    errors.trainingAttempts = 'trainingAttempts';
  const pastTasks = parseDecimal(trainingPastTasks);
  if (pastTasks !== null && pastTasks < ASSESSED_TASKS_MIN)
    errors.trainingPastTasks = 'trainingPastTasksTooFew';
  else if (!isWholeIn(pastTasks, ASSESSED_TASKS_MIN, TRAINING_PAST_TASKS_MAX))
    errors.trainingPastTasks = 'trainingPastTasks';
  if (!isQualityScore(qualityThreshold))
    errors.qualityThreshold = 'qualityScore';
  if (!isQualityScore(qualityDrop)) errors.qualityDrop = 'qualityScore';
  if (vectorStore === 'qdrant') {
    if (isBlank(qdrantUrl)) errors.qdrantUrl = 'qdrantUrlRequired';
    else if (!isHttpUrl(qdrantUrl)) errors.qdrantUrl = 'qdrantUrl';
    if (!isApiKeyLength(qdrantApiKey))
      errors.qdrantApiKey = 'modelProviderApiKey';
  }
  return errors;
}

// ---------- Large tool results (tool-result-reading R-5) ----------

export type ToolResultSettingsValues = {
  storeFromChars: string;
  previewChars: string;
  readMaxTokens: string;
};

const TOOL_RESULT_RANGE_TEXT: Readonly<
  Record<keyof ToolResultSettingsValues, FieldRuleKey>
> = {
  storeFromChars: 'toolResultStoreFromChars',
  previewChars: 'toolResultPreviewChars',
  readMaxTokens: 'toolResultReadMaxTokens',
};

const isToolResultField = (
  key: PropertyKey | undefined,
): key is keyof ToolResultSettingsValues =>
  typeof key === 'string' && key in TOOL_RESULT_RANGE_TEXT;

/** The typed texts as the request body; a text that is not a number becomes `NaN`, which the schema refuses. */
export function toolResultSettingsBodyOf(
  values: ToolResultSettingsValues,
): UpdateToolResultSettingsBody {
  const numberOf = (text: string): number => parseDecimal(text) ?? Number.NaN;
  return {
    storeFromChars: numberOf(values.storeFromChars),
    previewChars: numberOf(values.previewChars),
    readMaxTokens: numberOf(values.readMaxTokens),
  };
}

/**
 * The contract's body schema decides, as the server's 400 does: whole numbers within its bounds, and the
 * preview shorter than the threshold (its only custom rule).
 */
export function toolResultSettingsRules(
  values: ToolResultSettingsValues,
): FieldErrors<keyof ToolResultSettingsValues> {
  const parsed = UpdateToolResultSettingsBodySchema.safeParse(
    toolResultSettingsBodyOf(values),
  );
  const errors: FieldErrors<keyof ToolResultSettingsValues> = {};
  if (parsed.success) return errors;
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (!isToolResultField(field) || errors[field] !== undefined) continue;
    errors[field] =
      issue.code === 'custom'
        ? 'toolResultPreviewBelowThreshold'
        : TOOL_RESULT_RANGE_TEXT[field];
  }
  return errors;
}

// ---------- Grants (GR-01, MC-25, DC-14) ----------

/** The quota field's dollars: empty → `null` (no quota). Call after `quotaRules` passed. */
export function quotaUsdOf(text: string): number | null {
  return isBlank(text) ? null : parseDecimal(text);
}

export function quotaRules({ quota }: { quota: string }): FieldErrors<'quota'> {
  if (isBlank(quota)) return {};
  const typed = readDecimal(quota);
  const valid =
    typed !== null &&
    typed.decimals <= QUOTA_MAX_DECIMALS &&
    typed.value >= QUOTA_MIN_USD &&
    typed.value <= QUOTA_MAX_USD;
  return valid ? {} : { quota: 'quotaRange' };
}

export type GrantValues = {
  model: string;
  /** Only an allow has the quota field. */
  quota: string | null;
};

export function grantRules({
  model,
  quota,
}: GrantValues): FieldErrors<'model' | 'quota'> {
  const errors: FieldErrors<'model' | 'quota'> = {};
  if (model === '') errors.model = 'modelRequired';
  if (quota !== null) Object.assign(errors, quotaRules({ quota }));
  return errors;
}

// ---------- MCP servers (AD-09, MC-29) ----------

export type ServerValues = {
  name: string;
  url: string;
  mode: McpServerMode;
  sharedToken: string;
  /** The administrator's own token of the `token` mode (personal-token KD-6). */
  token: string;
  /** A ready OAuth client of the `oauth` mode; both empty when the server registers clients itself. */
  oauthClientId: string;
  oauthClientSecret: string;
  /** The administrator's note on the server; empty — none. */
  note: string;
};

type ServerField =
  'name' | 'url' | 'sharedToken' | 'token' | 'oauthClientId' | 'note';

export function serverRules({
  name,
  url,
  mode,
  sharedToken,
  token,
  oauthClientId,
  oauthClientSecret,
  note,
}: ServerValues): FieldErrors<ServerField> {
  const errors: FieldErrors<ServerField> = {};
  if (name === '' || !McpServerNameSchema.safeParse(name).success)
    errors.name = 'serverNameRule';
  if (!isSecureUrl(url)) errors.url = 'serverUrl';
  if (mode === 'shared')
    Object.assign(errors, sharedTokenRules({ sharedToken }));
  // The admin's own token has the shared token's bound and its message (MC-29).
  if (mode === 'token' && sharedTokenRules({ sharedToken: token }).sharedToken)
    errors.token = 'sharedToken';
  if (
    mode === 'oauth' &&
    oauthClientSecret !== '' &&
    oauthClientId.trim() === ''
  )
    errors.oauthClientId = 'oauthClientId';
  Object.assign(errors, serverNoteRules({ note }));
  return errors;
}

/**
 * The server's note, at registration and on its page (mcp-source-notes KD-5, AC-01.3): the contract's bound,
 * counted as the API counts it, without leading and trailing whitespace.
 */
export function serverNoteRules({
  note,
}: {
  note: string;
}): FieldErrors<'note'> {
  return note.trim().length <= MCP_SERVER_NOTE_MAX_LENGTH
    ? {}
    : { note: 'serverNote' };
}

/** The shared token, at registration and when it is replaced (DC-10): 1–4096 characters. */
export function sharedTokenRules({
  sharedToken,
}: {
  sharedToken: string;
}): FieldErrors<'sharedToken'> {
  return sharedToken.length >= 1 &&
    sharedToken.length <= SHARED_TOKEN_MAX_LENGTH
    ? {}
    : { sharedToken: 'sharedToken' };
}

// ---------- Model providers (model-providers MP-04, MC-4) ----------

export type ModelProviderValues = {
  name: string;
  baseUrl: string;
  apiKey: string;
};

/** Name, address and key bounds are those of `contracts`; an empty address or key is not sent. */
export function modelProviderRules({
  name,
  baseUrl,
  apiKey,
}: ModelProviderValues): FieldErrors<keyof ModelProviderValues> {
  const errors: FieldErrors<keyof ModelProviderValues> = {};
  if (isBlank(name)) errors.name = 'nameRequired';
  else if (!ModelProviderNameSchema.safeParse(name).success)
    errors.name = 'modelProviderNameRule';
  if (!isBlank(baseUrl) && !isHttpUrl(baseUrl))
    errors.baseUrl = 'modelProviderUrl';
  if (!isApiKeyLength(apiKey)) errors.apiKey = 'modelProviderApiKey';
  return errors;
}

// ---------- Model catalogue (AD-11, MC-30; model-providers MP-06, MC-7) ----------

type PriceTexts = Record<PriceField, string>;

export type ModelValues = {
  /** `null` until a provider is chosen. */
  provider: string | null;
  purpose: ModelPurpose;
  /** The model's name at the provider: the id is `{provider}/{modelName}`. */
  modelName: string;
  name: string;
  /** A chat model has all four; an embedding model only `inputUsdPerMTok`. */
  prices: PriceTexts;
  /** Chat only; `null` while "Different prices for long requests" is off. */
  longContext: { aboveInputTokens: string; prices: PriceTexts } | null;
  /** Embeddings only. */
  dimensions: string;
  /** Chat only: the line for users under the model's name (model-catalogue MK-04); `''` — none. */
  description: string;
  /** Chat only: "Calls tools"; `true` for a new chat model. */
  toolCalling: boolean;
  /** Chat only: "Sees images" (conversation-files CF-09); `false` for an embedding model. */
  vision: boolean;
  /** Chat only: "Reads PDFs". */
  pdfInput: boolean;
  /** Chat only: the levels the model accepts, ascending; none — it does not reason. */
  reasoningLevels: ModelReasoningLevel[];
  /** Chat only: the context window (context-window CW-01); `''` — no window. */
  contextWindowTokens: string;
  /** Chat only: the longest answer in tokens (model-catalogue MK-04); `''` — not set. */
  maxOutputTokens: string;
};

type ModelField =
  | 'provider'
  | 'modelName'
  | 'name'
  | 'dimensions'
  | 'contextWindowTokens'
  | 'maxOutputTokens'
  | PriceField
  | 'aboveInputTokens'
  | `long.${PriceField}`;

const isPrice = (text: string): boolean => {
  const price = parseDecimal(text);
  return price !== null && price >= 0;
};

/** The name at the provider makes a valid id with it: not empty, no whitespace (the id rule of `contracts`). */
function isModelName(provider: string | null, modelName: string): boolean {
  const trimmed = modelName.trim();
  if (trimmed === '') return false;
  return (
    provider === null ||
    ModelIdSchema.safeParse(`${provider}/${trimmed}`).success
  );
}

function isDimensions(text: string): boolean {
  const dimensions = parseDecimal(text);
  return (
    dimensions !== null &&
    Number.isInteger(dimensions) &&
    dimensions >= EMBEDDING_DIMENSIONS_MIN &&
    dimensions <= EMBEDDING_DIMENSIONS_MAX
  );
}

export function modelRules({
  provider,
  purpose,
  modelName,
  name,
  prices,
  longContext,
  dimensions,
  contextWindowTokens,
  maxOutputTokens,
}: ModelValues): FieldErrors<ModelField> {
  const errors: FieldErrors<ModelField> = {};
  if (provider === null) errors.provider = 'modelProviderRequired';
  if (!isModelName(provider, modelName))
    errors.modelName = 'modelNameAtProviderRequired';
  const nameLength = lengthOf(name.trim());
  if (nameLength < 1 || nameLength > MODEL_NAME_MAX_LENGTH)
    errors.name = 'modelNameLength';
  if (purpose === 'embedding') {
    if (!isPrice(prices.inputUsdPerMTok)) errors.inputUsdPerMTok = 'priceRule';
    if (!isDimensions(dimensions)) errors.dimensions = 'dimensionsRule';
    return errors;
  }
  if (
    !isBlank(contextWindowTokens) &&
    parseGroupedInteger(contextWindowTokens) === null
  )
    errors.contextWindowTokens = 'contextWindowRule';
  if (
    !isBlank(maxOutputTokens) &&
    parseGroupedInteger(maxOutputTokens) === null
  )
    errors.maxOutputTokens = 'maxOutputTokensRule';
  for (const field of PRICE_FIELDS) {
    if (!isPrice(prices[field])) errors[field] = 'priceRule';
  }
  if (longContext !== null) {
    if (parseGroupedInteger(longContext.aboveInputTokens) === null)
      errors.aboveInputTokens = 'thresholdRule';
    for (const field of PRICE_FIELDS) {
      if (!isPrice(longContext.prices[field]))
        errors[`long.${field}`] = 'priceRule';
    }
  }
  return errors;
}
