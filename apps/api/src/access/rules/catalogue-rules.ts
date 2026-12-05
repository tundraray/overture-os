import { PROVIDER_KINDS } from '@overture-os/agents';
import {
  ModelReasoningLevelSchema,
  modelProvider,
  type CatalogModel,
  type CreateCatalogModelBody,
  type ModelDefaultInvalidReason,
  type ModelProviderInvalidReason,
  type ModelProviderKind,
  type ModelPurpose,
  type ModelReasoningLevel,
  type UpdateCatalogModelBody,
} from '@overture-os/contracts';

/** The fields of an update body that belong to each purpose (model-catalogue design-catalogue.md, `PATCH /api/admin/models/:id`). */
const FIELDS_OF: Readonly<
  Record<ModelPurpose, readonly (keyof UpdateCatalogModelBody)[]>
> = {
  chat: [
    'name',
    'prices',
    'longContext',
    'reasoningLevels',
    'vision',
    'contextWindowTokens',
    'maxOutputTokens',
    'toolCalling',
    'pdfInput',
    'description',
    'main',
    'enabled',
  ],
  embedding: ['name', 'inputUsdPerMTok', 'enabled'],
};

const UPDATE_FIELDS: readonly (keyof UpdateCatalogModelBody)[] = [
  ...new Set([...FIELDS_OF.chat, ...FIELDS_OF.embedding]),
];

/** The levels in the platform's ascending order (model-catalogue FR-03). */
function ascending(
  levels: readonly ModelReasoningLevel[],
): ModelReasoningLevel[] {
  return ModelReasoningLevelSchema.options.filter((level) =>
    levels.includes(level),
  );
}

/**
 * A model of POST /api/admin/models as the catalogue keeps it (model-catalogue KD-1, AC-03.4, AC-04.6): enabled and
 * not main; a chat model calls tools, reads no PDF and does not reason unless the body says so, its levels ascending.
 */
export function newCatalogModel(body: CreateCatalogModelBody): CatalogModel {
  const provider = modelProvider(body.id);
  if (body.purpose === 'embedding')
    return {
      id: body.id,
      name: body.name,
      purpose: body.purpose,
      inputUsdPerMTok: body.inputUsdPerMTok,
      dimensions: body.dimensions,
      enabled: true,
      provider,
    };
  return {
    id: body.id,
    name: body.name,
    purpose: body.purpose,
    prices: body.prices,
    longContext: body.longContext,
    reasoningLevels: ascending(body.reasoningLevels ?? []),
    vision: body.vision ?? false,
    contextWindowTokens: body.contextWindowTokens ?? null,
    maxOutputTokens: body.maxOutputTokens ?? null,
    toolCalling: body.toolCalling ?? true,
    pdfInput: body.pdfInput ?? false,
    description: body.description ?? null,
    main: false,
    enabled: true,
    provider,
  };
}

/** The new value of a nullable field: `null` erases it, absence keeps the old one. */
function nullableChange<T>(change: T | null | undefined, before: T | null) {
  return change === undefined ? before : change;
}

export type ModelAdditionResult =
  | { readonly kind: 'ok' }
  | { readonly kind: 'invalid'; readonly reason: ModelProviderInvalidReason };

/**
 * Whether a model may join the catalogue (model-providers design-core.md): its provider is registered
 * (AC-05.3), and an embedding model's provider kind serves embeddings (AC-05.2). `providerKind` is the kind
 * of the provider named by the first part of the id, `null` when none is registered.
 */
export function modelAdditionRule(input: {
  readonly purpose: CreateCatalogModelBody['purpose'];
  readonly providerKind: ModelProviderKind | null;
}): ModelAdditionResult {
  if (input.providerKind === null)
    return { kind: 'invalid', reason: 'provider_unknown' };
  if (
    input.purpose === 'embedding' &&
    !PROVIDER_KINDS[input.providerKind].embeddings
  )
    return { kind: 'invalid', reason: 'embeddings_not_supported' };
  return { kind: 'ok' };
}

/** One value of PUT /api/admin/model-defaults: the purpose it is for, the id chosen and its catalogue row. */
export interface DefaultChoice {
  readonly purpose: ModelPurpose;
  readonly model: string;
  /** `undefined` — the id is not in the catalogue. */
  readonly catalogued: CatalogModel | undefined;
}

export type ModelDefaultsResult =
  | { readonly kind: 'ok' }
  | {
      readonly kind: 'invalid';
      readonly reason: ModelDefaultInvalidReason;
      /** The rejected id. */
      readonly model: string;
    };

/**
 * Whether the chosen default models may stand (AC-06.2, Invariants 3, 4): each is in the catalogue and of
 * its purpose, and the chat model calls tools (model-catalogue KD-5); whether it is enabled is not looked at. The first wrong choice is the answer; a `null` value is not a choice and is not passed.
 */
export function modelDefaultsRule(
  choices: readonly DefaultChoice[],
): ModelDefaultsResult {
  for (const { purpose, model, catalogued } of choices) {
    if (catalogued === undefined)
      return { kind: 'invalid', reason: 'model_unknown', model };
    if (catalogued.purpose !== purpose)
      return {
        kind: 'invalid',
        reason: purpose === 'chat' ? 'not_chat' : 'not_embedding',
        model,
      };
    // A disabled model may stay the default (AC-04.2); one without tool calling may not become it (KD-5).
    if (catalogued.purpose === 'chat' && !catalogued.toolCalling)
      return { kind: 'invalid', reason: 'tools_not_supported', model };
  }
  return { kind: 'ok' };
}

export type ModelUpdateResult =
  | { readonly kind: 'ok'; readonly after: CatalogModel }
  | {
      readonly kind: 'invalid';
      /** The body's fields that belong to the other purpose: 400 VALIDATION_FAILED. */
      readonly foreignFields: readonly string[];
    };

/**
 * The catalogue row after an update (PATCH /api/admin/models/:id): the purpose and id never change, each purpose
 * takes only its fields (`FIELDS_OF`), and a field of the other purpose refuses the whole update.
 */
export function modelUpdateRule(
  before: CatalogModel,
  change: UpdateCatalogModelBody,
): ModelUpdateResult {
  const foreignFields = UPDATE_FIELDS.filter(
    (field) =>
      change[field] !== undefined && !FIELDS_OF[before.purpose].includes(field),
  );
  if (foreignFields.length > 0) return { kind: 'invalid', foreignFields };
  if (before.purpose === 'embedding')
    return {
      kind: 'ok',
      after: {
        ...before,
        name: change.name ?? before.name,
        inputUsdPerMTok: change.inputUsdPerMTok ?? before.inputUsdPerMTok,
        enabled: change.enabled ?? before.enabled,
      },
    };
  return {
    kind: 'ok',
    after: {
      ...before,
      name: change.name ?? before.name,
      prices: change.prices ?? before.prices,
      longContext: nullableChange(change.longContext, before.longContext),
      reasoningLevels: ascending(
        change.reasoningLevels ?? before.reasoningLevels,
      ),
      vision: change.vision ?? before.vision,
      contextWindowTokens: nullableChange(
        change.contextWindowTokens,
        before.contextWindowTokens,
      ),
      maxOutputTokens: nullableChange(
        change.maxOutputTokens,
        before.maxOutputTokens,
      ),
      toolCalling: change.toolCalling ?? before.toolCalling,
      pdfInput: change.pdfInput ?? before.pdfInput,
      description: nullableChange(change.description, before.description),
      main: change.main ?? before.main,
      enabled: change.enabled ?? before.enabled,
    },
  };
}
