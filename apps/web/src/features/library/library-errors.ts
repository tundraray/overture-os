import { createElement, type ReactNode } from 'react';
import {
  LibraryErrorCode,
  LibraryRejectReasonSchema,
  ModelUnavailableReasonSchema,
  ForkRefusalReasonSchema,
  RecordNameTakenReasonSchema,
  ThreadsErrorCodeSchema,
  TrainingErrorCode,
  type RecordKind,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import { failedText } from '@/i18n/server-text';
import {
  modelRefusedReasonText,
  replyFailureText,
} from '@/features/account/access-texts';
import { isNotFound } from '@/lib/admin-errors';

import { formatModel } from '@overture-os/client';
import { isApiRequestError, type ApiRequestError } from '@/lib/api/api-request';
import { threadPath } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';
import type { ErrorsTranslator } from '@/i18n/catalog';

/**
 * Texts of the library's errors and refusals and where each one shows (design-web.md;
 * UXRD MC-6, MC-8, MC-10, MC-14, MC-16, MC-17). Screens keep no refusal texts of their own; each
 * function takes the `errors` messages, and a text that quotes the server is a node with its language mark.
 */

/**
 * The memory and training result screens show "Not found" only for this: a 404, or a 403 `MEMORY_FORBIDDEN`
 * or `TRAINING_FORBIDDEN` of a deep agent the viewer sees but whose memory or training is closed to them
 * (UXRD ME-04). Any other refusal stays an error.
 */
export const isHiddenFromViewer = (error: unknown): boolean =>
  isNotFound(error) ||
  (isApiRequestError(error) &&
    error.kind === 'http' &&
    error.status === 403 &&
    (error.code === LibraryErrorCode.MEMORY_FORBIDDEN ||
      error.code === TrainingErrorCode.TRAINING_FORBIDDEN));

/** MC-4. */
export const copyFailed = (t: ErrorsTranslator, cause: unknown): ReactNode =>
  failedText(t, 'copy', cause);

/** Where the answer came from: the same code reads differently in different places. */
export type LibraryErrorWhere =
  | 'record_page'
  | 'editor'
  | 'share'
  | 'panel'
  | 'message'
  | 'first_message'
  /** Under «Try again» of a failed reply (trainer-continue TN-02). */
  | 'retry'
  | 'restart'
  /** The script form on the deep agent's card (self-learning MC-15). */
  | 'script'
  /** Under "Train" (self-learning MC-9). */
  | 'train'
  /** In the activation dialog (self-learning MC-12). */
  | 'activate'
  /** Under the message field with the action chip (create-and-test MC-3). */
  | 'test_run'
  /** The "New plugin" dialog (plugins NP-01). */
  | 'new_plugin'
  /** The plugin page's base form and release block, and the rollback dialog of a plugin or an app. */
  | 'plugin_release'
  /** The "Add to plugin" dialog (plugins AP-01). */
  | 'add_to_plugin';

/** What the caller knows about the request that the error alone does not say. */
export type LibraryErrorContext = {
  where: LibraryErrorWhere;
  /** The record's kind: the taken name, an unavailable record, a refused start. */
  kind?: RecordKind;
  /** The name being saved. */
  name?: string;
  /** The model on the form (422 `model_not_allowed`). */
  model?: string;
  /** A server on the form the author has no access to (422 `server_not_allowed`). */
  server?: string;
  /** A refused restart: the record is the viewer's own. */
  own?: boolean;
  /** The conflict's wording for an administrator. */
  admin?: boolean;
  /** The conflict's changed fields, by their form labels. */
  changedFields?: readonly string[];
};

/** `choice` — the one chooser of AP-01: "Record" or "Plugin". */
export type LibraryErrorField =
  'name' | 'servers' | 'model' | 'agents' | 'skills' | 'choice';

export type LibraryErrorPlace =
  /** RV-02 instead of the page. */
  | { at: 'screen' }
  /** MC-10 above the save panel. */
  | { at: 'conflict' }
  | { at: 'field'; field: LibraryErrorField }
  | { at: 'form' }
  | { at: 'notice' }
  /** The notice under the message field. */
  | { at: 'composer' }
  /** The line under «Try again» of a failed reply. */
  | { at: 'retry' };

/** `open` — the notice carries "Open" to the record (MC-16). */
export type LibraryErrorText = {
  place: LibraryErrorPlace;
  text: ReactNode;
  open: boolean;
};

const START_REFUSED = 'START_REFUSED';

/** The general place of a context, for an error without a place of its own. */
function placeOf(where: LibraryErrorWhere): LibraryErrorPlace {
  switch (where) {
    case 'editor':
    case 'share':
    case 'panel':
    case 'script':
    case 'train':
    case 'activate':
    case 'new_plugin':
    case 'plugin_release':
    case 'add_to_plugin':
      return { at: 'form' };
    case 'record_page':
    case 'restart':
      return { at: 'notice' };
    case 'message':
    case 'first_message':
    case 'test_run':
      return { at: 'composer' };
    case 'retry':
      return { at: 'retry' };
  }
}

const at = (
  place: LibraryErrorPlace,
  text: ReactNode,
  open = false,
): LibraryErrorText => ({ place, text, open });

/** The "Systems" field of a server error. */
const SERVERS_PLACE: LibraryErrorPlace = { at: 'field', field: 'servers' };

/** The refused model of a 409 `START_REFUSED` body, as the core reads it. */
const refusedModel = (error: ApiRequestError): string | null =>
  error.model ?? null;

/**
 * model-providers MC-12 of a refused start: "{Reason} — the {kind} didn't start" for a start refused for the
 * model's provider, a disabled model, a model without tools or no default chat model; `null` — another reason. `model` is null only on
 * `model_not_configured`, or when the refusal names no model.
 */
function providerNotStarted(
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
function modelNotStarted(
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

/** The first message of a new conversation, refused at start: model-providers MC-11, or MC-16 for the chat. */
function firstMessageRefused(
  t: ErrorsTranslator,
  error: ApiRequestError,
): LibraryErrorText | null {
  const model = refusedModel(error);
  if (error.reason === 'model_not_configured')
    return at({ at: 'composer' }, t('library.chatModelNotConfigured'));
  if (
    ModelUnavailableReasonSchema.safeParse(error.reason).success ||
    error.reason === 'tools_not_supported'
  ) {
    return at(
      { at: 'composer' },
      replyFailureText(t, error.reason ?? null, model),
    );
  }
  const byModel =
    error.reason === 'model_not_allowed' ||
    error.reason === 'model_not_connected';
  return byModel && model !== null
    ? at(
        { at: 'composer' },
        t('library.chatNotStarted', { model: formatModel(model) }),
      )
    : null;
}

/** 409 `START_REFUSED`: MC-16 (or MC-12 for a provider reason) at "Start over" and on a message. */
function startRefused(
  t: ErrorsTranslator,
  error: ApiRequestError,
  context: LibraryErrorContext,
): LibraryErrorText | null {
  if (context.where === 'first_message') return firstMessageRefused(t, error);
  const place = placeOf(context.where);
  const kind = context.kind ?? 'agent';
  const model = refusedModel(error);
  if (error.reason === 'record_unavailable')
    return at(place, t('library.unavailable', { kind }));
  const byProvider = providerNotStarted(t, error.reason, model, kind);
  if (byProvider !== null) return at(place, byProvider, true);
  const byModel =
    error.reason === 'model_not_allowed' ||
    error.reason === 'model_not_connected';
  if (!byModel || model === null)
    return at(place, failedText(t, 'save', error));
  return at(place, modelNotStarted(t, model, kind, context.own === true), true);
}

function rejected(
  t: ErrorsTranslator,
  error: ApiRequestError,
  context: LibraryErrorContext,
): LibraryErrorText {
  const form = placeOf(context.where);
  const fallback = failedText(t, 'save', error);
  const reason = LibraryRejectReasonSchema.safeParse(error.reason);
  if (!reason.success) return at(form, fallback);
  switch (reason.data) {
    case 'server_not_allowed':
      return at(
        SERVERS_PLACE,
        context.server === undefined
          ? fallback
          : t('library.serverNotAllowed', { server: context.server }),
      );
    case 'all_servers_not_allowed':
      return at(SERVERS_PLACE, fallback);
    case 'model_not_allowed':
      return at(
        { at: 'field', field: 'model' },
        context.model === undefined
          ? fallback
          : t('library.modelNotAllowed', { model: formatModel(context.model) }),
      );
    case 'tools_not_supported':
      return at(
        { at: 'field', field: 'model' },
        context.model === undefined
          ? fallback
          : t('library.modelNoTools', { model: formatModel(context.model) }),
      );
    case 'agent_not_visible':
      return at({ at: 'field', field: 'agents' }, fallback);
    case 'skill_not_visible':
      return at({ at: 'field', field: 'skills' }, fallback);
    case 'builtin':
    case 'holder_not_found':
    case 'program_invalid':
      return at(form, fallback);
  }
}

function nameTaken(
  t: ErrorsTranslator,
  error: ApiRequestError,
  context: LibraryErrorContext,
): LibraryErrorText {
  // `own` names the group the name is taken in; the place says which: the plugins (MC-26) or one plugin's records (MC-25).
  if (context.name !== undefined) {
    if (context.where === 'new_plugin' || context.where === 'plugin_release')
      return at(
        { at: 'field', field: 'name' },
        t('library.pluginNameTaken', { name: context.name }),
      );
    if (context.where === 'add_to_plugin' && context.kind !== undefined)
      return at(
        { at: 'field', field: 'choice' },
        t('library.nameTakenInPlugin', {
          kind: context.kind,
          name: context.name,
        }),
      );
  }
  const place: LibraryErrorPlace = { at: 'field', field: 'name' };
  const reason = RecordNameTakenReasonSchema.safeParse(error.reason);
  if (reason.success && reason.data === 'system')
    return at(place, t('library.systemName'));
  // In the panel an administrator's own names are the system records' (deep-agents MC-29).
  if (
    reason.success &&
    reason.data === 'own' &&
    context.admin === true &&
    context.name !== undefined
  )
    return at(place, t('library.systemNameTaken', { name: context.name }));
  if (
    reason.success &&
    context.kind !== undefined &&
    context.name !== undefined
  ) {
    return at(
      place,
      t('library.nameTaken', { kind: context.kind, name: context.name }),
    );
  }
  return at(place, failedText(t, 'save', error));
}

function conflict(
  t: ErrorsTranslator,
  context: LibraryErrorContext,
): LibraryErrorText {
  if (context.where === 'script')
    return at({ at: 'conflict' }, t('library.conflict.script'));
  const admin = context.admin === true;
  // The release block has no MC-10 block: the record's conflict text stands as the form's error, the page re-read.
  if (context.where === 'plugin_release')
    return at(
      { at: 'form' },
      t(admin ? 'library.conflict.admin' : 'library.conflict.own'),
    );
  const fields = context.changedFields ?? [];
  const text =
    fields.length === 0
      ? t(admin ? 'library.conflict.admin' : 'library.conflict.own')
      : t(
          admin ? 'library.conflict.adminFields' : 'library.conflict.ownFields',
          { fields: fields.join(', ') },
        );
  return at({ at: 'conflict' }, text);
}

/** MC-18: the reason a conversation cannot be forked now; `null` — another refusal or one without a text. */
function forkReason(t: ErrorsTranslator, error: unknown): string | null {
  if (
    !isApiRequestError(error) ||
    error.code !== ThreadsErrorCodeSchema.enum.FORK_REFUSED
  )
    return null;
  const reason = ForkRefusalReasonSchema.exclude(['not_a_chat']).safeParse(
    error.reason,
  );
  return reason.success ? t(`fork.reason.${reason.data}`) : null;
}

/** MC-18: the notice of a refused "Fork chat". */
export function forkRefusalText(t: ErrorsTranslator, error: unknown): string {
  const reason = forkReason(t, error);
  return reason === null ? t('fork.failed') : t('fork.refused', { reason });
}

/** A link to the conversation a running test run is in, for a `t.rich` text's `<link>` (create-and-test KD-8). */
function runningLink(running: { id: string }) {
  return function RunningLink(chunks: ReactNode): ReactNode {
    return createElement(
      ShellLink,
      {
        href: threadPath(running.id),
        className: 'underline underline-offset-2',
      },
      chunks,
    );
  };
}

/** MC-3 of a message for the trainer the server refused: a running test run is named by a link to its conversation. */
function testRunRefused(t: ErrorsTranslator, error: unknown): ReactNode {
  if (!isApiRequestError(error)) return failedText(t, 'test_run', error);
  if (error.code === TrainingErrorCode.TRAINING_FORBIDDEN)
    return t('library.testRun.forbidden');
  if (
    error.code === TrainingErrorCode.TEST_RUN_RUNNING &&
    error.testRun !== undefined
  )
    return t.rich('library.testRun.running', {
      title: error.testRun.title,
      link: runningLink(error.testRun),
    });
  return failedText(t, 'test_run', error);
}

/**
 * trainer-continue MC-3: why a trainer's conversation refused a message (`send`) or a retry (`retry`); `null` — no reason
 * of its own: the place's general failure text. `name` — the agent being trained. A running test run is named by a link
 * to its conversation. A closed conversation names only a deleted agent, and only for a message: a retry it refuses
 * leaves with the re-read view.
 */
function trainerRefusal(
  t: ErrorsTranslator,
  error: ApiRequestError,
  action: 'send' | 'retry',
  name: string | undefined,
): ReactNode {
  switch (error.code) {
    case TrainingErrorCode.TRAINING_FORBIDDEN:
      return t('library.trainer.forbidden', { action });
    case TrainingErrorCode.SELF_LEARNING_OFF:
      return t('library.trainer.selfLearningOff', { action });
    case TrainingErrorCode.TRAINING_RUNNING:
      return name === undefined
        ? null
        : t('library.trainer.trainingRunning', { action, name });
    case TrainingErrorCode.TEST_RUN_RUNNING: {
      const running = error.testRun;
      if (running === undefined) return null;
      return t.rich('library.trainer.testRunRunning', {
        action,
        title: running.title,
        link: runningLink(running),
      });
    }
    case TrainingErrorCode.TRAINER_NOT_ACCEPTING:
      return action === 'send' && error.reason === 'agent_deleted'
        ? t('library.trainer.agentDeleted')
        : null;
    default:
      return null;
  }
}

/**
 * A refused library request as its place and text. `null` — no text of its own, only in a message's field or under
 * «Try again»: the field shows the failed send line of chat-shell MC-27 (network, 5xx, a refused first message without
 * a model), the retry its turn-context MC-7 state.
 * An unknown code reads "Couldn't save: {reason}" with the server's message marked English.
 */
export function describeLibraryError(
  t: ErrorsTranslator,
  error: unknown,
  context: LibraryErrorContext & {
    where: Exclude<LibraryErrorWhere, 'message' | 'first_message' | 'retry'>;
  },
): LibraryErrorText;
export function describeLibraryError(
  t: ErrorsTranslator,
  error: unknown,
  context: LibraryErrorContext,
): LibraryErrorText | null;
export function describeLibraryError(
  t: ErrorsTranslator,
  error: unknown,
  context: LibraryErrorContext,
): LibraryErrorText | null {
  // A training's refusals are read by code and message only: their `START_REFUSED` carries no model; an activation
  // stopped by a skill names it.
  if (context.where === 'train' || context.where === 'activate') {
    const skill = isApiRequestError(error) ? error.unavailableSkill : undefined;
    return at(
      { at: 'form' },
      skill !== undefined
        ? t(`library.skillUnavailable.${skill.reason}`, { name: skill.name })
        : isApiRequestError(error) &&
            error.code === TrainingErrorCode.TRAINING_NO_PAST_TASKS
          ? t('library.noPastTasks')
          : isApiRequestError(error) &&
              error.code === TrainingErrorCode.TRAINING_BASE_CHANGED
            ? t('library.activeVersionChanged')
            : failedText(t, context.where, error),
    );
  }
  if (context.where === 'test_run')
    return at({ at: 'composer' }, testRunRefused(t, error));
  if (context.where === 'retry') {
    if (!isApiRequestError(error)) return null;
    const text = trainerRefusal(t, error, 'retry', context.name);
    return text === null ? null : at({ at: 'retry' }, text);
  }
  const inMessage =
    context.where === 'message' || context.where === 'first_message';
  if (!isApiRequestError(error) || error.kind === 'network') {
    return inMessage
      ? null
      : at(placeOf(context.where), failedText(t, 'save', error));
  }

  switch (error.code) {
    case LibraryErrorCode.RECORD_NOT_FOUND:
      if (context.where === 'record_page' || context.where === 'editor')
        return at({ at: 'screen' }, t('library.notFound'));
      // plugins MC-8: the skill chip names its skill; the chip and the text stay in the field.
      if (inMessage && context.kind === 'skill' && context.name !== undefined)
        return at(
          { at: 'composer' },
          t('library.skillGone', { name: context.name }),
        );
      // Without a kind the message carried several records, and the refusal does not say which is gone.
      if (inMessage)
        return at(
          { at: 'composer' },
          context.kind === undefined
            ? t('library.oneGone')
            : t('library.unavailable', { kind: context.kind }),
        );
      break;
    case LibraryErrorCode.RECORD_VERSION_CONFLICT:
      return conflict(t, context);
    case LibraryErrorCode.RECORD_NAME_TAKEN:
      return nameTaken(t, error, context);
    case LibraryErrorCode.RECORD_REJECTED:
      return rejected(t, error, context);
    case START_REFUSED:
      return startRefused(t, error, context);
    case ThreadsErrorCodeSchema.enum.MODEL_REFUSED: {
      // turn-context MC-3: a new conversation's first message refused for its model choice; text and choice stay.
      const reason = modelRefusedReasonText(t, error);
      if (context.where === 'first_message' && reason !== null)
        return at(
          { at: 'composer' },
          t('modelChoice.firstMessage', { reason }),
        );
      break;
    }
    case TrainingErrorCode.TRAINING_FORBIDDEN:
    case TrainingErrorCode.SELF_LEARNING_OFF:
    case TrainingErrorCode.TRAINING_RUNNING:
    case TrainingErrorCode.TEST_RUN_RUNNING:
    case TrainingErrorCode.TRAINER_NOT_ACCEPTING: {
      if (context.where !== 'message') break;
      const text = trainerRefusal(t, error, 'send', context.name);
      return text === null ? null : at({ at: 'composer' }, text);
    }
  }
  return inMessage
    ? null
    : at(placeOf(context.where), failedText(t, 'save', error));
}

/** What the tool-call block knows about the refused call. */
export type RefusalContext = {
  /** `start_agent` or `start_deep_agent`. */
  tool: string;
  kind: RecordKind;
  /** `refusalDetail.model` of the result, never the call's arguments. */
  model: string | null;
  /** The record the call names; without it the block has no action. */
  recordId: string | null;
  /** The record is the viewer's own. */
  own: boolean;
};

export type RefusalText = {
  text: string;
  action: { label: string; recordId: string } | null;
};

/**
 * The text and action of a refused library call (MC-16, MC-17; model-providers MC-12). `null` — not the library's refusal,
 * or one without a UXRD text: the block shows the platform's general refusal text.
 */
export function describeRefusal(
  t: ErrorsTranslator,
  reason: ToolRefusalReason | null,
  context: RefusalContext,
): RefusalText | null {
  const { kind, model, recordId } = context;
  const open =
    recordId === null ? null : { label: t('library.open'), recordId };
  switch (reason) {
    case 'record_unavailable':
      return { text: t('library.unavailable', { kind }), action: null };
    case 'model_not_allowed':
      return {
        text: modelNotStarted(t, model, kind, context.own),
        action: open,
      };
    case 'run_limit':
      return { text: t('library.runLimit'), action: null };
    case 'model_not_configured':
    case 'provider_missing':
    case 'provider_disabled':
    case 'provider_key_missing':
    case 'model_disabled':
    case 'tools_not_supported': {
      const text = providerNotStarted(t, reason, model, kind);
      return text === null ? null : { text, action: open };
    }
    default:
      return null;
  }
}
