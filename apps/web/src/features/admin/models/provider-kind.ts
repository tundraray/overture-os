import type { ModelProviderKind } from '@overture-os/contracts';
import type { ModelsTranslator } from '@overture-os/ui';

export type ProviderKindText = {
  /** the type's name. */
  label: string;
  /** the hint under the type's radio button; Anthropic has none. */
  hint: string | null;
  /** the hint of "Address". */
  baseUrlHint: string;
  /** the hint of "Key". */
  apiKeyHint: string;
};

/** the words of a provider type. */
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

/** the name the type puts into "Name" of a new provider; an OpenAI-compatible one has none. */
export const DEFAULT_PROVIDER_NAME: Readonly<
  Record<ModelProviderKind, string | null>
> = {
  anthropic: 'anthropic',
  gemini: 'google',
  openai_compatible: null,
};
