import {
  modelProvider,
  type CatalogModel,
  type ModelProviderKind,
  type ModelProviderState,
  type ModelProviderView,
  type ModelPurpose,
  type ModelUnavailableReason,
} from '@overture-os/contracts';
import type { ModelsTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import type { ModelListRow } from '@/components/model-list-view';

/**
 * Model providers in the panel (model-providers design-web.md, KD-5): readiness of a model by the list of
 * providers, the options of a model choice, and the words of provider types and short reasons.
 */

/** A provider's `state` from `core` decides readiness: the web never repeats which kind needs a key. */
const REASON_OF_STATE: Readonly<
  Record<ModelProviderState, ModelUnavailableReason | null>
> = {
  ready: null,
  disabled: 'provider_disabled',
  key_missing: 'provider_key_missing',
};

/** Why a model does not work now: its provider is missing, off or without a needed key; `null` — it works. */
export function modelUnavailableReason(
  modelId: string,
  providers: readonly Pick<ModelProviderView, 'name' | 'state'>[],
): ModelUnavailableReason | null {
  const name = modelProvider(modelId);
  const provider = providers.find((candidate) => candidate.name === name);
  return provider === undefined
    ? 'provider_missing'
    : REASON_OF_STATE[provider.state];
}

/**
 * Why a place does not let a model be chosen (model-catalogue MK-07, MC-6, MC-7): its provider or its own switch, an
 * employee's quota used up, or no tool calling.
 */
export type ModelChoiceReason =
  ModelUnavailableReason | 'quota_exhausted' | 'tools_not_supported';

/** UXRD MC-6, MC-7, MC-8: the short reason on the badge of a model that cannot be chosen. */
const unavailableShortText = (
  t: ModelsTranslator,
  reason: ModelChoiceReason,
): string => t(`unavailable.${reason}`);

/**
 * Where a model is chosen (model-catalogue MK-07): an agent's model — the agent editor and the conversation's menu,
 * which run agents on an employee's money; a grant, which gives a right to any chat model; a default model.
 */
export type ModelPlace = 'agent' | 'grant' | 'default';

/** What each place checks beyond the provider and the model's own switch. */
const PLACE_CHECKS: Readonly<
  Record<ModelPlace, { quota: boolean; tools: boolean }>
> = {
  agent: { quota: true, tools: true },
  grant: { quota: false, tools: false },
  default: { quota: false, tools: true },
};

/** The first reason the model cannot be chosen at `place`: the provider and the model's switch, the quota, the tools. */
export function choiceReason(
  model: { exhausted?: boolean; toolCalling?: boolean },
  readiness: ModelUnavailableReason | null,
  place: ModelPlace,
): ModelChoiceReason | null {
  if (readiness !== null) return readiness;
  const checks = PLACE_CHECKS[place];
  if (checks.quota && model.exhausted === true) return 'quota_exhausted';
  if (checks.tools && model.toolCalling === false) return 'tools_not_supported';
  return null;
}

/** A catalogue model's readiness: off by its own switch, else by its provider. */
export function catalogueReadiness(
  models: readonly Pick<CatalogModel, 'id' | 'enabled'>[],
  providers: readonly Pick<ModelProviderView, 'name' | 'state'>[],
): (modelId: string) => ModelUnavailableReason | null {
  return (modelId) =>
    models.find((model) => model.id === modelId)?.enabled === false
      ? 'model_disabled'
      : modelUnavailableReason(modelId, providers);
}

/** A model a choice can offer: a catalogue row, or an employee's model mapped to these fields. */
export type ModelOptionSource = {
  id: string;
  name: string;
  purpose: ModelPurpose;
  /** Only an embedding model has it. */
  dimensions?: number;
  /** A chat model's tool calling; an embedding model has none. */
  toolCalling?: boolean;
  /** An employee's quota on the model is used up; a catalogue row has none. */
  exhausted?: boolean;
};

export type ModelOption = {
  value: string;
  name: string;
  provider: string;
  /** `null` for a chat model. */
  dimensions: number | null;
  unavailableReason: ModelChoiceReason | null;
};

/** A reason the list shows on the row; the others (provider, switch) keep the model out of the list. */
const SHOWN_REASONS: ReadonlySet<ModelChoiceReason> = new Set([
  'quota_exhausted',
  'tools_not_supported',
]);

/**
 * The options of a model choice (model-catalogue MK-07, model-providers MP-08): only models of `purpose`, each with
 * why `place` does not let it be chosen. A model whose provider does not work or which is off is not offered, unless
 * it is the `selected` one; a model without tools or with its quota used up stays, unavailable. By provider name and
 * then by title in the page's language.
 */
export function modelOptions({
  models,
  purpose,
  place,
  readinessOf,
  selected,
  locale,
}: {
  models: readonly ModelOptionSource[];
  purpose: ModelPurpose;
  place: ModelPlace;
  readinessOf: (modelId: string) => ModelUnavailableReason | null;
  selected: string | null;
  locale: Locale;
}): ModelOption[] {
  return models
    .filter((model) => model.purpose === purpose)
    .map((model): ModelOption => ({
      value: model.id,
      name: model.name,
      provider: modelProvider(model.id),
      dimensions: model.dimensions ?? null,
      unavailableReason: choiceReason(model, readinessOf(model.id), place),
    }))
    .filter(
      (option) =>
        option.value === selected ||
        option.unavailableReason === null ||
        SHOWN_REASONS.has(option.unavailableReason),
    )
    .sort(
      (a, b) =>
        a.provider.localeCompare(b.provider, locale) ||
        a.name.localeCompare(b.name, locale),
    );
}

/** An option as a row of `ModelList`: the dimensions as the second caption, the reason in its short words. */
export const modelListRow = (
  t: ModelsTranslator,
  option: ModelOption,
): ModelListRow => ({
  model: option.value,
  name: option.name,
  detail: option.dimensions === null ? null : String(option.dimensions),
  unavailable:
    option.unavailableReason === null
      ? null
      : unavailableShortText(t, option.unavailableReason),
});

export type ProviderKindText = {
  /** MC-3, MC-4: the type's name. */
  label: string;
  /** MC-4: the hint under the type's radio button; Anthropic has none. */
  hint: string | null;
  /** MC-4: the hint of "Address". */
  baseUrlHint: string;
  /** MC-4: the hint of "Key". */
  apiKeyHint: string;
};

/** UXRD KD-1, MC-3, MC-4: the words of a provider type. */
export function providerKindText(
  t: ModelsTranslator,
  kind: ModelProviderKind,
): ProviderKindText {
  return {
    label: t(`kind.${kind}.label`),
    hint: kind === 'anthropic' ? null : t(`kind.${kind}.hint`),
    baseUrlHint: t(`kind.${kind}.baseUrlHint`),
    apiKeyHint:
      kind === 'openai_compatible'
        ? t('kind.openai_compatible.apiKeyHint')
        : t('kind.keyNeededHint'),
  };
}

/** MP-04: the name the type puts into "Name" of a new provider; an OpenAI-compatible one has none. */
export const DEFAULT_PROVIDER_NAME: Readonly<
  Record<ModelProviderKind, string | null>
> = {
  anthropic: 'anthropic',
  gemini: 'google',
  openai_compatible: null,
};
