import {
  LibraryErrorCode,
  ThreadsErrorCodeSchema,
  type ChipRecord,
  type DelayedRefusal,
} from '@overture-os/contracts';
import type { ChatTranslator } from '@/i18n/catalog';
import { isApiRequestError } from '@/lib/api/api-request';

/**
 * The texts of a delayed message's refusals and failures (composer-context MC-8, MC-9; DC-14, DC-15). The platform's
 * own text never shows: each reason has one fixed text.
 */

/** The reason a refused delay names (DC-14): the chip's record is gone, the conversation is gone, or anything else. */
function delayRefusalOf(error: unknown): DelayedRefusal {
  if (!isApiRequestError(error)) return 'not_accepted';
  if (error.code === LibraryErrorCode.RECORD_NOT_FOUND)
    return 'agent_unavailable';
  if (error.code === ThreadsErrorCodeSchema.enum.THREAD_NOT_FOUND)
    return 'conversation_closed';
  return 'not_accepted';
}

/** A 400 `SEND_AT_PASSED`: the term passed by the server's clock; the dialog shows it at the field «Time» (DC-13). */
export const isSendAtPassed = (error: unknown): boolean =>
  isApiRequestError(error) &&
  error.code === ThreadsErrorCodeSchema.enum.SEND_AT_PASSED;

/**
 * MC-9 reason. «Agent unavailable» names the chip's agent; a row without a chip cannot carry that refusal, and reads as
 * any other.
 */
export function delayedReasonText(
  t: ChatTranslator,
  refusal: DelayedRefusal,
  record: ChipRecord | null,
): string {
  if (refusal === 'agent_unavailable' && record !== null)
    return t('delayed.reasons.agent_unavailable', { name: record.name });
  if (refusal === 'conversation_closed')
    return t('delayed.reasons.conversation_closed');
  return t('delayed.reasons.not_accepted');
}

/** MC-8: the line of the dialog «Send later» after a refused delay other than `SEND_AT_PASSED`. */
export const delayRefusedText = (
  t: ChatTranslator,
  error: unknown,
  record: ChipRecord | null,
): string =>
  t('sendLater.refused', {
    reason: delayedReasonText(t, delayRefusalOf(error), record),
  });

/**
 * MC-9: the error line under a row whose «Send now» or «Delete» failed; null for 404 `DELAYED_NOT_FOUND` — the row
 * already went, and the re-read takes it away (DC-15).
 */
export function delayedActionErrorText(
  t: ChatTranslator,
  action: 'send' | 'delete',
  error: unknown,
): string | null {
  if (
    isApiRequestError(error) &&
    error.code === ThreadsErrorCodeSchema.enum.DELAYED_NOT_FOUND
  )
    return null;
  return t(action === 'send' ? 'delayed.sendFailed' : 'delayed.deleteFailed');
}
