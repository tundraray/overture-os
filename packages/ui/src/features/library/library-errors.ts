import { createElement, type ReactNode } from 'react';
import {
  LibraryErrorCode,
  LibraryRejectReasonSchema,
  RecordNameTakenReasonSchema,
  TrainingErrorCode,
  type RecordKind,
  type ToolRefusalReason,
  threadPath,
} from '@overture-os/contracts';

import {
  formatModel,
  isApiRequestError,
  type ApiRequestError,
} from '@overture-os/client';
import { failedText } from '../../server-text';
import { modelNotStarted, providerNotStarted } from '../../send-refusal';
import { isNotFound } from '../../admin-errors';
import type { ErrorsTranslator } from '../../translators';
import { ShellLink } from '../../shell-link';

/**
 * Texts of the library's errors and refusals and where each one shows. Screens keep no refusal texts of their own; each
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

/** Where the answer came from: the same code reads differently in different places. */
type LibraryErrorWhere =
  | 'editor'
  | 'share'
  /** The script form on the deep agent's card. */
  | 'script'
  /** Under "Train". */
  | 'train'
  /** In the activation dialog. */
  | 'activate'
  /** The "New plugin" dialog. */
  | 'new_plugin'
  /** The plugin page's base form and release block, and the rollback dialog of a plugin or an app. */
  | 'plugin_release'
  /** The "Add to plugin" dialog. */
  | 'add_to_plugin';

/** What the caller knows about the request that the error alone does not say. */
type LibraryErrorContext = {
  where: LibraryErrorWhere;
  /** The record's kind, for the taken name. */
  kind?: RecordKind;
  /** The name being saved. */
  name?: string;
  /** The model on the form (422 `model_not_allowed`). */
  model?: string;
  /** A server on the form the author has no access to (422 `server_not_allowed`). */
  server?: string;
  /** The conflict's wording for an administrator. */
  admin?: boolean;
  /** The conflict's changed fields, by their form labels. */
  changedFields?: readonly string[];
};

/** `choice` — the one chooser of the "Add to plugin" dialog: "Record" or "Plugin". */
type LibraryErrorField =
  'name' | 'servers' | 'model' | 'agents' | 'skills' | 'choice';

type LibraryErrorPlace =
  /** "Not found" instead of the page. */
  | { at: 'screen' }
  /** The block above the save panel. */
  | { at: 'conflict' }
  | { at: 'field'; field: LibraryErrorField }
  | { at: 'form' };

export type LibraryErrorText = {
  place: LibraryErrorPlace;
  text: ReactNode;
};

const at = (place: LibraryErrorPlace, text: ReactNode): LibraryErrorText => ({
  place,
  text,
});

/** The general place, for an error without a place of its own. */
const FORM_PLACE: LibraryErrorPlace = { at: 'form' };

/** The "Systems" field of a server error. */
const SERVERS_PLACE: LibraryErrorPlace = { at: 'field', field: 'servers' };

function rejected(
  t: ErrorsTranslator,
  error: ApiRequestError,
  context: LibraryErrorContext,
): LibraryErrorText {
  const fallback = failedText(t, 'save', error);
  const reason = LibraryRejectReasonSchema.safeParse(error.reason);
  if (!reason.success) return at(FORM_PLACE, fallback);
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
      return at(FORM_PLACE, fallback);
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
  // The release block has no conflict block: the record's conflict text stands as the form's error, the page re-read.
  if (context.where === 'plugin_release')
    return at(
      FORM_PLACE,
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

/** A link to the conversation a running test run is in, for a `t.rich` text's `<link>` (create-and-test KD-8). */
export function runningLink(id: string, chunks: ReactNode): ReactNode {
  return createElement(
    ShellLink,
    {
      href: threadPath(id),
      className: 'underline underline-offset-2',
    },
    chunks,
  );
}

/**
 * A refused library request as its place and text. An unknown code reads "Couldn't save: {reason}" with the server's
 * message marked English.
 */
export function describeLibraryError(
  t: ErrorsTranslator,
  error: unknown,
  context: LibraryErrorContext,
): LibraryErrorText {
  // A training's refusals are read by code and message only: their `START_REFUSED` carries no model; an activation
  // stopped by a skill names it.
  if (context.where === 'train' || context.where === 'activate') {
    const skill = isApiRequestError(error) ? error.unavailableSkill : undefined;
    return at(
      FORM_PLACE,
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
  const fallback = at(FORM_PLACE, failedText(t, 'save', error));
  if (!isApiRequestError(error) || error.kind === 'network') return fallback;

  switch (error.code) {
    case LibraryErrorCode.RECORD_NOT_FOUND:
      return context.where === 'editor'
        ? at({ at: 'screen' }, t('library.notFound'))
        : fallback;
    case LibraryErrorCode.RECORD_VERSION_CONFLICT:
      return conflict(t, context);
    case LibraryErrorCode.RECORD_NAME_TAKEN:
      return nameTaken(t, error, context);
    case LibraryErrorCode.RECORD_REJECTED:
      return rejected(t, error, context);
    default:
      return fallback;
  }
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
