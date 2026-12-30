import type { useTranslations } from 'use-intl';

import { threadRefusal } from '@overture-os/client';
import {
  chosenRecords,
  LibraryErrorCode,
  ThreadsErrorCodeSchema,
  type DelayedMessage,
  type MessageTool,
  type SendRefusal,
} from '@overture-os/contracts';

type ChatTranslator = ReturnType<typeof useTranslations<'chat'>>;

/**
 * The texts of a delayed message's refusals and failures (composer-context MC-8, MC-9; DC-14, DC-15). The platform's
 * own text never shows: each reason has one fixed text.
 */

/** The reason a refused delay names (DC-14): a chosen record is gone, the conversation is gone, or anything else. */
function delayRefusalOf(error: unknown): SendRefusal {
  const code = threadRefusal(error)?.code;
  if (code === LibraryErrorCode.RECORD_NOT_FOUND) return 'agent_unavailable';
  if (code === ThreadsErrorCodeSchema.enum.THREAD_NOT_FOUND)
    return 'conversation_closed';
  return 'not_accepted';
}

/** A 400 `SEND_AT_PASSED`: the term passed by the server's clock; the dialog shows it at the field «Time» (DC-13). */
export const isSendAtPassed = (error: unknown): boolean =>
  threadRefusal(error)?.code === ThreadsErrorCodeSchema.enum.SEND_AT_PASSED;

/**
 * The reason under a refused row. «Agent unavailable» names the message's one record, and none of several: the refusal
 * does not say which. A refusal this conversation cannot have reads as any other: an unavailable agent of a row without
 * records, or `model_unavailable`, which only the start of a new conversation gives. A message with an open document or
 * file points at it without a name: the row keeps only its number.
 */
export function delayedReasonText(
  t: ChatTranslator,
  refusal: SendRefusal,
  { tools, screen }: Pick<DelayedMessage, 'tools' | 'screen'>,
): string {
  const [record, ...others] = chosenRecords(tools);
  if (refusal === 'agent_unavailable' && record !== undefined)
    return others.length === 0
      ? t('delayed.reasons.agent_unavailable', { name: record.name })
      : t('delayed.reasons.one_unavailable');
  if (refusal === 'conversation_closed' || refusal === 'interrupted')
    return t(`delayed.reasons.${refusal}`);
  return t(
    screen === null || screen.kind === 'thread'
      ? 'delayed.reasons.not_accepted'
      : 'delayed.reasons.material_closed',
  );
}

/** MC-8: the line of the dialog «Send later» after a refused delay other than `SEND_AT_PASSED`. */
export const delayRefusedText = (
  t: ChatTranslator,
  error: unknown,
  tools: MessageTool[],
): string =>
  t('sendLater.refused', {
    // The open document or file is checked only when the message goes.
    reason: delayedReasonText(t, delayRefusalOf(error), {
      tools,
      screen: null,
    }),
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
    threadRefusal(error)?.code === ThreadsErrorCodeSchema.enum.DELAYED_NOT_FOUND
  )
    return null;
  return t(action === 'send' ? 'delayed.sendFailed' : 'delayed.deleteFailed');
}
