import type { ReactNode } from 'react';
import {
  formatModel,
  isApiRequestError,
  type ApiRequestError,
} from '@overture-os/client';
import {
  AppsErrorCodeSchema,
  LibraryErrorCode,
  ModelRefusedReasonSchema,
  ModelUnavailableReasonSchema,
  ThreadsErrorCodeSchema,
  ToolRefusalReasonSchema,
  TrainingErrorCode,
  type ModelRefusedReason,
  type RecordKind,
} from '@overture-os/contracts';
import { firstMessageRefusal, type ErrorsTranslator } from './reply-failure';
import { trainerRefusal, type RunningLink } from './reply-error';
import { failedText } from './server-text';
import { actionReasonText } from './tool-reason';
import type { enErrors as errorMessages } from './translations';

/**
 * model-providers MC-12 of a refused start: "{Reason} — the {kind} didn't start" for a start refused for the
 * model's provider, a disabled model, a model without tools or no default chat model; `null` — another reason. `model` is null only on
 * `model_not_configured`, or when the refusal names no model.
 */
export function providerNotStarted(
  t: ErrorsTranslator,
  reason: string | null | undefined,
  model: string | null,
  kind: RecordKind,
): string | null {
  if (reason === 'model_not_configured')
    return t('library.providerNotStarted.model_not_configured', { kind });
  const known =
    reason === 'tools_not_supported'
      ? reason
      : ModelUnavailableReasonSchema.safeParse(reason).data;
  if (known === undefined) return null;
  return model === null
    ? t(`library.providerNotStarted.unnamed.${known}`, { kind })
    : t(`library.providerNotStarted.named.${known}`, {
        kind,
        model: formatModel(model),
      });
}

/** MC-16 of a start refused for the model, with what the viewer can do: change its model, or copy it. */
export function modelNotStarted(
  t: ErrorsTranslator,
  model: string | null,
  kind: RecordKind,
  own: boolean,
): string {
  if (model === null)
    return t(
      own ? 'library.notStarted.ownUnnamed' : 'library.notStarted.otherUnnamed',
      { kind },
    );
  return t(own ? 'library.notStarted.own' : 'library.notStarted.other', {
    kind,
    model: formatModel(model),
  });
}

/** 409 `START_REFUSED` of an agent: MC-16, or MC-12 for a provider reason; `open` — the record explains it. */
export function startRefusal(
  t: ErrorsTranslator,
  error: ApiRequestError,
  { kind, own }: { kind: RecordKind; own: boolean },
): { text: ReactNode; open: boolean } {
  const { reason, model = null } = error;
  if (reason === 'record_unavailable')
    return { text: t('library.unavailable', { kind }), open: false };
  const byProvider = providerNotStarted(t, reason, model, kind);
  if (byProvider !== null) return { text: byProvider, open: true };
  if (
    model === null ||
    (reason !== 'model_not_allowed' && reason !== 'model_not_connected')
  )
    return { text: failedText(t, 'save', error), open: false };
  return { text: modelNotStarted(t, model, kind, own), open: true };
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
function modelRefusedReasonText(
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

/** MC-3 of a message for the trainer the server refused: a running test run is named by a link to its conversation. */
function testRunRefused(
  t: ErrorsTranslator,
  error: unknown,
  link: RunningLink,
): ReactNode {
  if (!isApiRequestError(error)) return failedText(t, 'test_run', error);
  if (error.code === TrainingErrorCode.TRAINING_FORBIDDEN)
    return t('library.testRun.forbidden');
  if (
    error.code === TrainingErrorCode.TEST_RUN_RUNNING &&
    error.testRun !== undefined
  ) {
    const running = error.testRun;
    return t.rich('library.testRun.running', {
      title: error.testRun.title,
      link: (children) => link(running.id, children),
    });
  }
  return failedText(t, 'test_run', error);
}

const MATERIAL_CODES: ReadonlySet<string | undefined> = new Set([
  ThreadsErrorCodeSchema.enum.ITEM_FORBIDDEN,
  ThreadsErrorCodeSchema.enum.DOCUMENT_NOT_FOUND,
  ThreadsErrorCodeSchema.enum.FILE_NOT_FOUND,
]);

/** The message was refused for a document or file it carries that the user can no longer open. */
export const isMaterialClosed = (error: unknown): boolean =>
  isApiRequestError(error) && MATERIAL_CODES.has(error.code);

/** What the sender knows of a refused message that the refusal does not say. */
export type SendContext = {
  /** `test_run` — a message for the trainer, refused as its start. */
  where: 'message' | 'first_message' | 'test_run';
  /** The kind and name of the only record chosen for the message; in a trainer's conversation, the trained agent's name. */
  kind?: RecordKind;
  name?: string;
};

/**
 * Why the server refused a message, for the line under the message field. `null` — no text of its own: the field shows
 * the general failed send line.
 */
export function sendRefusalText(
  t: ErrorsTranslator,
  error: unknown,
  { where, kind, name }: SendContext,
  link: RunningLink,
): ReactNode {
  if (isMaterialClosed(error)) return t('materialClosed');
  if (where === 'test_run') return testRunRefused(t, error, link);
  if (!isApiRequestError(error) || error.code === undefined) return null;
  const { code, reason, testRun } = error;
  if (where === 'message') {
    const text = trainerRefusal(
      t,
      { code, reason, testRun },
      'send',
      name,
      link,
    );
    if (text !== null) return text;
  }
  switch (code) {
    case LibraryErrorCode.RECORD_NOT_FOUND:
      if (kind === 'skill' && name !== undefined)
        return t('library.skillGone', { name });
      // Without a kind the message carried several records, and the refusal does not say which is gone.
      return kind === undefined
        ? t('library.oneGone')
        : t('library.unavailable', { kind });
    case ThreadsErrorCodeSchema.enum.START_REFUSED:
      return where === 'first_message'
        ? firstMessageRefusal(t, error)
        : startRefusal(t, error, { kind: kind ?? 'agent', own: false }).text;
    case ThreadsErrorCodeSchema.enum.MODEL_REFUSED: {
      const refused = modelRefusedReasonText(t, error);
      return where === 'first_message' && refused !== null
        ? t('modelChoice.firstMessage', { reason: refused })
        : null;
    }
    case AppsErrorCodeSchema.enum.ACTION_UNAVAILABLE:
      return reason === 'desktop_offline'
        ? t('cliFailure.desktop_offline')
        : actionReasonText(
            t,
            {
              reason: ToolRefusalReasonSchema.safeParse(reason).data ?? null,
              program: undefined,
            },
            name ?? '',
          );
    case AppsErrorCodeSchema.enum.PLUGIN_OFF:
      // In a started conversation the reason stands in place of the field.
      return name === undefined
        ? null
        : t('actionUnavailable.plugin_off', { plugin: name });
    default:
      return null;
  }
}
