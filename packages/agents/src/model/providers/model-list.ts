import {
  ascendingLevels,
  MODEL_DESCRIPTION_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  ModelIdSchema,
  type ModelReasoningLevel,
  ModelReasoningLevelSchema,
  NEW_CHAT_MODEL_FIELDS,
  priceRecord,
  type ProviderModel,
  TokenCountSchema,
} from '@overture-os/contracts';

/**
 * Reading a provider's model list, one reader per kind (model-catalogue KD-2, DD «Как адаптер читает список каждого
 * вида»). The answer is foreign data: only known fields of the right type are taken, a value not reported is `null`
 * and a mark not reported keeps the default of a model added by hand.
 */

type ChatModelView = Omit<
  Extract<ProviderModel, { purpose: 'chat' }>,
  'inCatalogue'
>;
type EmbeddingModelView = Omit<
  Extract<ProviderModel, { purpose: 'embedding' }>,
  'inCatalogue'
>;

/** A model of the list as the registry gives it; the admin service adds `inCatalogue`. */
export type ProviderModelView = ChatModelView | EmbeddingModelView;

/** A model of a page and when it appeared at the provider, in ms; `null` — the provider does not say. */
export interface ListedModel {
  readonly model: ProviderModelView;
  readonly createdAt: number | null;
}

/** One page of the list: its models and the cursor of the next page, `null` on the last one. */
export interface ModelsPage {
  readonly models: readonly ListedModel[];
  readonly next: string | null;
}

/** The levels a provider means when it reports only «reasons». */
const STANDARD_LEVELS: readonly ModelReasoningLevel[] = [
  'low',
  'medium',
  'high',
];

const PER_MILLION = 1_000_000;
/** Significant digits a price keeps: drops the float noise of the ×10⁶ (0.0000001 → 0.1, not 0.09999…). */
const PRICE_PRECISION = 12;

const GEMINI_MODEL_PREFIX = 'models/';
const GEMINI_EMBEDDING_METHOD = 'embedContent';

export function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null
    ? Reflect.get(value, name)
    : undefined;
}

function arrayField(value: unknown, name: string): readonly unknown[] | null {
  const items = field(value, name);
  return Array.isArray(items) ? items : null;
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** A name or description cut to the catalogue's bound; `null` when absent or blank. */
function cutText(value: unknown, maxLength: number): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text.slice(0, maxLength);
}

/** A token count the catalogue can hold; `null` for any other value. */
function tokens(value: unknown): number | null {
  const count = TokenCountSchema.safeParse(value);
  return count.success ? count.data : null;
}

/** Dollars per token (a number or a decimal string) as dollars per million; a negative price is «not set». */
function pricePerMillion(value: unknown): number | null {
  const perToken =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof perToken !== 'number' || !Number.isFinite(perToken)) return null;
  if (perToken < 0) return null;
  return Number((perToken * PER_MILLION).toPrecision(PRICE_PRECISION));
}

/** A model id at the provider the catalogue can take: the whole id passes `ModelIdSchema`. */
function providerModelName(provider: string, value: unknown): string | null {
  return typeof value === 'string' &&
    ModelIdSchema.safeParse(`${provider}/${value}`).success
    ? value
    : null;
}

/** The fields a provider may report about a chat model; the rest keep the defaults. */
type Reported = Partial<Omit<ChatModelView, 'id' | 'purpose'>>;

const UNREPORTED: Omit<ChatModelView, 'id' | 'purpose'> = {
  name: null,
  ...NEW_CHAT_MODEL_FIELDS,
  prices: priceRecord(() => null),
};

function chatModel(
  provider: string,
  name: string,
  reported: Reported,
): ProviderModelView {
  return {
    id: `${provider}/${name}`,
    purpose: 'chat',
    ...UNREPORTED,
    ...reported,
  };
}

/** The page's model list, each item read by `read`; an item without a usable id is skipped. */
function readItems(
  items: readonly unknown[],
  read: (item: unknown, name: string) => ListedModel,
  nameOf: (item: unknown) => string | null,
): ListedModel[] {
  return items.flatMap((item) => {
    const name = nameOf(item);
    return name === null ? [] : [read(item, name)];
  });
}

function supported(capability: unknown): boolean {
  return field(capability, 'supported') === true;
}

/** The effort levels Anthropic marks supported; without any, a thinking model gets the standard levels. */
function anthropicLevels(capabilities: unknown): ModelReasoningLevel[] {
  const effort = field(capabilities, 'effort');
  const levels = ModelReasoningLevelSchema.options.filter((level) =>
    supported(field(effort, level)),
  );
  if (levels.length > 0) return levels;
  return supported(field(capabilities, 'thinking')) ? [...STANDARD_LEVELS] : [];
}

function dateMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Anthropic: `data`, the next page after `last_id` while `has_more`. */
export function readAnthropicPage(
  body: unknown,
  provider: string,
): ModelsPage | null {
  const data = arrayField(body, 'data');
  if (data === null) return null;
  const models = readItems(
    data,
    (item, name) => {
      const capabilities = field(item, 'capabilities');
      return {
        createdAt: dateMs(field(item, 'created_at')),
        model: chatModel(provider, name, {
          name: cutText(field(item, 'display_name'), MODEL_NAME_MAX_LENGTH),
          contextWindowTokens: tokens(field(item, 'max_input_tokens')),
          maxOutputTokens: tokens(field(item, 'max_tokens')),
          reasoningLevels: anthropicLevels(capabilities),
          vision: supported(field(capabilities, 'image_input')),
          pdfInput: supported(field(capabilities, 'pdf_input')),
        }),
      };
    },
    (item) => providerModelName(provider, field(item, 'id')),
  );
  const next =
    field(body, 'has_more') === true
      ? nonEmptyText(field(body, 'last_id'))
      : null;
  return { models, next };
}

/** Gemini: `models`, the next page by `nextPageToken`; the answer's order, no dates. */
export function readGeminiPage(
  body: unknown,
  provider: string,
): ModelsPage | null {
  const data = arrayField(body, 'models');
  if (data === null) return null;
  const models = readItems(
    data,
    (item, name) => {
      const methods = arrayField(item, 'supportedGenerationMethods') ?? [];
      const title = cutText(field(item, 'displayName'), MODEL_NAME_MAX_LENGTH);
      if (methods.includes(GEMINI_EMBEDDING_METHOD)) {
        return {
          createdAt: null,
          model: {
            id: `${provider}/${name}`,
            purpose: 'embedding',
            name: title,
          },
        };
      }
      return {
        createdAt: null,
        model: chatModel(provider, name, {
          name: title,
          contextWindowTokens: tokens(field(item, 'inputTokenLimit')),
          maxOutputTokens: tokens(field(item, 'outputTokenLimit')),
          reasoningLevels:
            field(item, 'thinking') === true ? [...STANDARD_LEVELS] : [],
          description: cutText(
            field(item, 'description'),
            MODEL_DESCRIPTION_MAX_LENGTH,
          ),
        }),
      };
    },
    (item) => {
      const name = field(item, 'name');
      return providerModelName(
        provider,
        typeof name === 'string' && name.startsWith(GEMINI_MODEL_PREFIX)
          ? name.slice(GEMINI_MODEL_PREFIX.length)
          : name,
      );
    },
  );
  return { models, next: nonEmptyText(field(body, 'nextPageToken')) };
}

/**
 * The levels of an OpenAI-compatible model: `reasoning.supported_efforts`; without it, `reasoning` among the
 * supported parameters or `reasoning: true` give the standard levels.
 */
function openAICompatibleLevels(item: unknown): ModelReasoningLevel[] {
  const reasoning = field(item, 'reasoning');
  const efforts = arrayField(reasoning, 'supported_efforts');
  if (efforts !== null) return ascendingLevels(efforts);
  const parameters = arrayField(item, 'supported_parameters') ?? [];
  return parameters.includes('reasoning') || reasoning === true
    ? [...STANDARD_LEVELS]
    : [];
}

/** `tools` among the supported parameters, else `tool_call`, else the default. */
function openAICompatibleToolCalling(item: unknown): boolean {
  const parameters = arrayField(item, 'supported_parameters');
  if (parameters !== null) return parameters.includes('tools');
  const toolCall = field(item, 'tool_call');
  return typeof toolCall === 'boolean' ? toolCall : UNREPORTED.toolCalling;
}

/**
 * OpenAI-compatible: `data` in one request. Each field is read where a server of the kind puts it, so one reader
 * serves a router with `pricing` and `architecture`, a server with `max_input_tokens` and `tool_call`, and OpenAI
 * itself with only `id` and `created`.
 */
export function readOpenAICompatiblePage(
  body: unknown,
  provider: string,
): ModelsPage | null {
  const data = arrayField(body, 'data');
  if (data === null) return null;
  const models = readItems(
    data,
    (item, name) => {
      const created = field(item, 'created');
      const modalities =
        arrayField(field(item, 'architecture'), 'input_modalities') ?? [];
      const pricing = field(item, 'pricing');
      return {
        createdAt: typeof created === 'number' ? created * 1000 : null,
        model: chatModel(provider, name, {
          name: cutText(field(item, 'name'), MODEL_NAME_MAX_LENGTH),
          contextWindowTokens:
            tokens(field(item, 'context_length')) ??
            tokens(field(item, 'max_input_tokens')),
          maxOutputTokens:
            tokens(
              field(field(item, 'top_provider'), 'max_completion_tokens'),
            ) ?? tokens(field(item, 'max_output_tokens')),
          reasoningLevels: openAICompatibleLevels(item),
          toolCalling: openAICompatibleToolCalling(item),
          vision: modalities.includes('image'),
          pdfInput: modalities.includes('file'),
          description: cutText(
            field(item, 'description'),
            MODEL_DESCRIPTION_MAX_LENGTH,
          ),
          prices: {
            inputUsdPerMTok: pricePerMillion(field(pricing, 'prompt')),
            outputUsdPerMTok: pricePerMillion(field(pricing, 'completion')),
            cacheWriteUsdPerMTok: pricePerMillion(
              field(pricing, 'input_cache_write'),
            ),
            cacheReadUsdPerMTok: pricePerMillion(
              field(pricing, 'input_cache_read'),
            ),
          },
        }),
      };
    },
    (item) => providerModelName(provider, field(item, 'id')),
  );
  return { models, next: null };
}

/** Newest first when every model has a date (a stable sort), else the provider's order. */
export function newestFirst(
  listed: readonly ListedModel[],
): ProviderModelView[] {
  const dated = listed.every((entry) => entry.createdAt !== null);
  const ordered = dated
    ? [...listed].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    : listed;
  return ordered.map((entry) => entry.model);
}
