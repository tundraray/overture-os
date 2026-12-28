import {
  isProviderFailureReason,
  type ProviderFailureReason,
} from '@overture-os/client';
import { AgentFailureReasonSchema } from '@overture-os/contracts';
import type { ErrorsTranslator } from '@/i18n/catalog';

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

/** AP-05 and NV-01: one rule for the title prefix and the badge — over 99 reads `99+`. */
export const awaitingLabel = (count: number): string =>
  count > 99 ? '99+' : String(count);
