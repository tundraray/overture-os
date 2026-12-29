import type { ModelProviderKind } from '@overture-os/contracts';
import type { ModelsTranslator } from '@overture-os/ui';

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
