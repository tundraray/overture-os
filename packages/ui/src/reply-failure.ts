import type { useTranslations } from 'use-intl';

import { formatModel, isProviderFailureReason } from '@overture-os/client';
import { ModelUnavailableReasonSchema } from '@overture-os/contracts';

export type ErrorsTranslator = ReturnType<typeof useTranslations<'errors'>>;

/**
 * MC-11 by the reason, "Couldn't get a reply." for a model error (chat-shell TH-08) and for any
 * other error of a reply; `model` is the model ID of the failed call, null when none is known (the reply error
 * block of a `failed` event with `model: null`, turn-context KD-8).
 * A provider reason names the model by its ID label (model-providers design-web.md).
 */
export function replyFailureText(
  t: ErrorsTranslator,
  reason: string | null,
  model: string | null,
): string {
  if (reason === 'no_models_allowed') return t('noModelsAllowed');
  if (isProviderFailureReason(reason)) {
    return model === null
      ? t(`replyFailure.provider.unnamed.${reason}`)
      : t(`replyFailure.provider.named.${reason}`, {
          model: formatModel(model),
        });
  }
  if (reason === 'model_disabled' || reason === 'tools_not_supported') {
    return model === null
      ? t(`replyFailure.unnamed.${reason}`)
      : t(`replyFailure.${reason}`, { model: formatModel(model) });
  }
  if (
    reason === 'turn_limit' ||
    reason === 'model_refused' ||
    reason === 'empty_answer' ||
    reason === 'answer_limit'
  )
    return t(`replyFailure.${reason}`);
  if (model === null) return t('replyFailed');
  if (reason === 'model_not_allowed' || reason === 'model_not_connected') {
    return t(`replyFailure.${reason}`, { model: formatModel(model) });
  }
  return t('replyFailed');
}

/** The first message of a new conversation, refused at start: model-providers MC-11, or MC-16 for the chat. */
export function firstMessageRefusal(
  t: ErrorsTranslator,
  error: { reason?: string; model?: string | null },
): string | null {
  const { reason, model = null } = error;
  if (reason === 'model_not_configured')
    return t('library.chatModelNotConfigured');
  if (
    ModelUnavailableReasonSchema.safeParse(reason).success ||
    reason === 'tools_not_supported'
  ) {
    return replyFailureText(t, reason ?? null, model);
  }
  return (reason === 'model_not_allowed' || reason === 'model_not_connected') &&
    model !== null
    ? t('library.chatNotStarted', { model: formatModel(model) })
    : null;
}
