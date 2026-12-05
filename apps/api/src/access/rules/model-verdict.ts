import type { EmbeddingVerdict, ModelVerdict } from '@overture-os/agents';
import type { CatalogModel } from '@overture-os/contracts';
import type { ModelPrice } from '@overture-os/runtime';
import type { EffectiveAccess } from './effective-access';

export interface ModelVerdictInput {
  /** The employee is enabled. */
  readonly active: boolean;
  /** The model's catalogue row; `undefined` for a model outside the catalogue. An embedding model is not called this way. */
  readonly catalogued: CatalogModel | undefined;
  /** `effectiveAccess` of the employee's grants. */
  readonly access: EffectiveAccess;
  /** The platform pays for the call (a nightly review, daily-learning): the employee's quota is not checked. */
  readonly platformSpend: boolean;
  /** The employee's spend on the model this month (`monthOf`); not read for the platform's spend. */
  readonly spentUsd: number;
  /** UTC month `YYYY-MM` of `spentUsd`. */
  readonly month: string;
}

/** Catalogue prices as the token ledger takes them: `above` is the long-context tier. */
function priceOf(
  model: Extract<CatalogModel, { purpose: 'chat' }>,
): ModelPrice {
  const { longContext } = model;
  if (longContext === null) return { ...model.prices };
  return {
    ...model.prices,
    above: {
      ...longContext.prices,
      inputTokens: longContext.aboveInputTokens,
    },
  };
}

/**
 * Whether the employee may call the model (design-access.md): enabled, a chat model in the catalogue, the model
 * enabled and calling tools (model-catalogue KD-4, KD-5), allowed and not denied, spend below the quota unless the
 * platform pays — in this order. An
 * allowed call carries the catalogue price (KD-3), the reasoning levels, the vision and PDF marks and the answer limit (model-catalogue KD-1, KD-7). An embedding model is not connected for a call: it
 * goes through `AccessGate.embedding` (model-providers design-core.md).
 */
export function modelVerdict(input: ModelVerdictInput): ModelVerdict {
  if (!input.active) return { kind: 'refused', reason: 'owner_disabled' };
  if (input.catalogued === undefined || input.catalogued.purpose !== 'chat')
    return { kind: 'refused', reason: 'model_not_connected' };
  // A property of the model goes before the rights: the employee sees why the model is off, not "no right" (model-catalogue KD-4, KD-5).
  if (!input.catalogued.enabled)
    return { kind: 'refused', reason: 'model_disabled' };
  if (!input.catalogued.toolCalling)
    return { kind: 'refused', reason: 'tools_not_supported' };
  const access = input.access.model(input.catalogued.id);
  if (!access.allowed) {
    const reason =
      input.access.allowedModels().length === 0
        ? 'no_models_allowed'
        : 'model_not_allowed';
    return { kind: 'refused', reason };
  }
  if (
    !input.platformSpend &&
    access.quotaUsd !== null &&
    quotaExhausted(input.spentUsd, access.quotaUsd)
  ) {
    return {
      kind: 'refused',
      reason: 'quota_exhausted',
      spentUsd: input.spentUsd,
      quotaUsd: access.quotaUsd,
      month: input.month,
    };
  }
  return {
    kind: 'allowed',
    price: priceOf(input.catalogued),
    reasoningLevels: input.catalogued.reasoningLevels,
    vision: input.catalogued.vision,
    pdfInput: input.catalogued.pdfInput,
    maxOutputTokens: input.catalogued.maxOutputTokens,
  };
}

export interface EmbeddingVerdictInput {
  /** The employee is enabled; `true` for the platform's own call. */
  readonly active: boolean;
  /** The default embedding model's catalogue row; `undefined` while none is chosen. */
  readonly model: Extract<CatalogModel, { purpose: 'embedding' }> | undefined;
}

/**
 * Whether a call of the default embedding model may run (model-providers design-core.md KD-6): the employee is
 * enabled, a default is chosen and it is enabled (model-catalogue KD-4). No right and no quota is read.
 */
export function embeddingVerdict(
  input: EmbeddingVerdictInput,
): EmbeddingVerdict {
  if (!input.active) return { kind: 'refused', reason: 'owner_disabled' };
  if (input.model === undefined)
    return { kind: 'refused', reason: 'model_not_configured' };
  if (!input.model.enabled)
    return { kind: 'refused', reason: 'model_disabled' };
  return {
    kind: 'allowed',
    model: input.model.id,
    inputUsdPerMTok: input.model.inputUsdPerMTok,
    dimensions: input.model.dimensions,
  };
}

/** DC-8: the quota is used up when the month's spend is not below it; the check and "My access" share it (DC-9). */
export function quotaExhausted(spentUsd: number, quotaUsd: number): boolean {
  return spentUsd >= quotaUsd;
}
