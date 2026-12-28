import {
  ModelRefusedReasonSchema,
  ThreadsErrorCodeSchema,
  type ModelRefusedReason,
  type MyModel,
  type MyModels,
} from '@overture-os/contracts';
import { failureReasonText } from '@/lib/agent-format';
import {
  formatMonth,
  formatQuota,
  utcMonthOf,
  type Formatter,
} from '@/i18n/formats';
import type { ErrorsTranslator } from '@/i18n/catalog';
import { enErrors as errorMessages } from '@overture-os/ui';
import { isApiRequestError } from '@/lib/api/api-request';

/**
 * Texts of the access refusals and failures (enterprise-access UXRD, MC-10, MC-11, MC-14, MC-17): one
 * message for each, picked by the reason. Model IDs read as `formatModel` gives them, the quota line names
 * the model by its catalogue name.
 */

/**
 * The row whose amounts a quota failure at `at` shows: the event's model, while the answer is for the
 * event's UTC month and the quota is still spent. Otherwise the amounts would not be the ones the agent
 * hit, and the line reads without them.
 */
export function quotaRowOf(
  models: MyModels,
  model: string,
  at: string,
): MyModel | null {
  if (models.month !== utcMonthOf(new Date(at))) return null;
  return (
    models.models.find((row) => row.model === model && row.exhausted) ?? null
  );
}

/** The share of the quota at or below which the remaining amount is shown under the composer (chat-elements AC-08.1). */
const QUOTA_LOW_SHARE = 0.1;

/** The view of the quota line EL-05: little left, or used up; `null` — no limit, or more than a tenth left (AC-08.4). */
export type QuotaWarning = 'low' | 'usedUp';

export function quotaWarningOf(row: MyModel): QuotaWarning | null {
  if (row.quotaUsd === null) return null;
  if (row.exhausted) return 'usedUp';
  return row.remainingUsd !== null &&
    row.remainingUsd <= row.quotaUsd * QUOTA_LOW_SHARE
    ? 'low'
    : null;
}

/** The day a quota resets, `YYYY-MM-DD`: the first of the UTC month after `now`'s, as the API counts spend (AC-08.3). */
export function quotaResetDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}

/** QS-01 (MC-14) without the time, which the event line adds; without a row or a quota — "Failed: quota used up". */
export function quotaFailureText(
  t: ErrorsTranslator,
  format: Formatter,
  row: MyModel | null,
  month: string,
): string {
  if (row === null || row.quotaUsd === null) {
    return t('failedEvent', {
      reason: failureReasonText(t, 'quota_exhausted').text,
    });
  }
  return t('quota.failure', {
    model: row.name,
    spent: format.number(row.spentUsd, 'usd'),
    quota: formatQuota(format, row.quotaUsd),
    month: formatMonth(format, month),
  });
}

/** MC-17: the polite announcement of a QS-01 line. */
export function quotaFailureAnnouncement(
  t: ErrorsTranslator,
  row: MyModel | null,
): string {
  return row === null
    ? t('quota.announcement')
    : t('quota.announcementNamed', { model: row.name });
}

/** The key of a `MODEL_REFUSED` reason's phrase (turn-context design-web.md, Error handling). */
function modelRefusedKey(
  reason: ModelRefusedReason,
): keyof typeof errorMessages.modelChoice.reason {
  switch (reason) {
    case 'model_not_allowed':
    case 'no_models_allowed':
    case 'owner_disabled':
      return 'notAllowed';
    case 'quota_exhausted':
      return 'quota';
    case 'reasoning_not_supported':
      return 'reasoning';
    case 'model_disabled':
      return 'disabled';
    case 'tools_not_supported':
      return 'tools';
    case 'model_not_connected':
    case 'provider_missing':
    case 'provider_disabled':
    case 'provider_key_missing':
      return 'provider';
  }
}

/** The phrase of a 409 `MODEL_REFUSED` (turn-context MC-2, MC-3); `null` — another error, or a reason without one. */
export function modelRefusedReasonText(
  t: ErrorsTranslator,
  error: unknown,
): string | null {
  if (
    !isApiRequestError(error) ||
    error.code !== ThreadsErrorCodeSchema.enum.MODEL_REFUSED
  )
    return null;
  const reason = ModelRefusedReasonSchema.safeParse(error.reason);
  return reason.success
    ? t(`modelChoice.reason.${modelRefusedKey(reason.data)}`)
    : null;
}

/** MC-2: the line under the model menu after a choice the server did not save. */
export function modelChoiceFailureText(
  t: ErrorsTranslator,
  error: unknown,
): string {
  const reason = modelRefusedReasonText(t, error);
  return reason === null
    ? t('modelChoice.failed')
    : t('modelChoice.refused', { reason });
}
