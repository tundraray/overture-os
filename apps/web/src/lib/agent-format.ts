import { formatModel, type ModelNames } from '@overture-os/client';
import {
  AgentFailureReasonSchema,
  type AgentFailureReason,
} from '@overture-os/contracts';
import type { ErrorsTranslator, FormatsTranslator } from '@/i18n/catalog';

/** The failure reasons of a model provider (model-providers UXRD MC-9). */
export const PROVIDER_FAILURE_REASONS = [
  'provider_missing',
  'provider_disabled',
  'provider_key_missing',
  'provider_key_rejected',
  'provider_unavailable',
  'provider_tools_rejected',
] as const satisfies readonly AgentFailureReason[];
export type ProviderFailureReason = (typeof PROVIDER_FAILURE_REASONS)[number];

export const isProviderFailureReason = (
  reason: string | null,
): reason is ProviderFailureReason =>
  PROVIDER_FAILURE_REASONS.some((known) => known === reason);

/**
 * The MC-9 words of a provider reason (model-providers design-web.md, KD-7), lowercase as after "Failed:" and
 * "Reason:"; `model` is the model's label, and without it the words name no model.
 */
export function providerFailureText(
  t: ErrorsTranslator,
  reason: ProviderFailureReason,
  model?: string,
): string {
  return model === undefined
    ? t(`providerReason.unnamed.${reason}`)
    : t(`providerReason.named.${reason}`, { model });
}

/** MC-10: the second line under a provider failure — who can fix it, or that a retry may help. */
export function providerFailureHint(
  t: ErrorsTranslator,
  reason: ProviderFailureReason,
): string {
  return t(
    reason === 'provider_unavailable'
      ? 'providerHint.retry'
      : 'providerHint.admin',
  );
}

/**
 * The words after "Failed:" (event line) and "Reason:" (report) for a failure reason, and the code to show as
 * the hint when the words do not name it (KD-6): every reason an agent fails with by itself has its message,
 * so a new one does not compile without it; any other reads "platform error". `model` — the label a
 * provider reason names.
 */
export function failureReasonText(
  t: ErrorsTranslator,
  reason: string | null,
  model?: string,
): { text: string; hint: string | null } {
  const named = AgentFailureReasonSchema.safeParse(reason);
  if (!named.success) return { text: t('platformFailure'), hint: reason };
  if (isProviderFailureReason(named.data))
    return { text: providerFailureText(t, named.data, model), hint: null };
  return { text: t(`failureReason.${named.data}`), hint: null };
}

/** The model a record runs on: `null` is the default chat model, named when `names` knows it. */
export function formatRecordModel(
  t: FormatsTranslator,
  modelId: string | null,
  names?: ModelNames,
): string {
  if (modelId !== null) return formatModel(modelId, names);
  const defaultModel = names?.defaultModel;
  if (defaultModel === undefined) return t('defaultModel');
  if (defaultModel === null) return t('defaultModelUnset');
  return t('defaultModelNamed', { model: formatModel(defaultModel, names) });
}

/** The deep agent brief's three parts in card order (MC-9, MC-20); each reads `agents.brief.{part}`. */
export const BRIEF_PARTS = ['question', 'boundaries', 'result'] as const;

/** AP-05 and NV-01: one rule for the title prefix and the badge — over 99 reads `99+`. */
export const awaitingLabel = (count: number): string =>
  count > 99 ? '99+' : String(count);
