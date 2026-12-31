import type { ReactNode } from 'react';
import { type useTranslations } from 'use-intl';

import { formatModel } from '@overture-os/client';
import {
  CONNECT_SERVER_TOOL,
  CREATE_RECORD_TOOL,
  DELETE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  RefusalDetailSchema,
  RunInterruptionSchema,
  ToolInterruptionSchema,
  ToolRefusalReasonSchema,
  type ChatRecordTool,
  type ToolRefusalReason,
} from '@overture-os/contracts';

import { hasMessage } from './has-message';
import { field, type CallOutcome } from './tool-outcome';
import { enErrors as errorMessages } from './translations';

type ErrorsTranslator = ReturnType<typeof useTranslations<'errors'>>;
type ChatTranslator = ReturnType<typeof useTranslations<'chat'>>;
type AgentsTranslator = ReturnType<typeof useTranslations<'agents'>>;

const RECORD_CHANGE_TOOLS: ReadonlySet<string> = new Set<ChatRecordTool>([
  CREATE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  DELETE_RECORD_TOOL,
]);

export function refusalText(
  t: ErrorsTranslator,
  reason: ToolRefusalReason,
  model: string | null,
): string | null {
  if (model !== null && hasMessage(errorMessages.refusalWithModel, reason)) {
    return t(`refusalWithModel.${reason}`, { model: formatModel(model) });
  }

  return hasMessage(errorMessages.refusal, reason)
    ? t(`refusal.${reason}`)
    : null;
}

/**
 * Why a plugin's action was refused, or why a CLI takes no message here; a reason that is not known or has no text reads
 * as a refusal of the platform. `plugin` — the plugin's name in the page's language.
 */
export function actionReasonText(
  t: ErrorsTranslator,
  reason: ToolRefusalReason | null,
  plugin: string,
): string {
  if (reason === null) return t('platformRefusal');

  return hasMessage(errorMessages.actionUnavailable, reason)
    ? t(`actionUnavailable.${reason}`, { plugin })
    : (refusalText(t, reason, null) ?? t('platformRefusal'));
}

/** The refused model of a refusal by model: `refusalDetail.model` of the result, never the call's arguments. */
export function refusedModel(artifact: unknown): string | null {
  return (
    RefusalDetailSchema.safeParse(field(artifact, 'refusalDetail')).data
      ?.model ?? null
  );
}

export function refusalReasonOf(artifact: unknown): ToolRefusalReason | null {
  const reason = ToolRefusalReasonSchema.safeParse(
    field(artifact, 'refusalReason'),
  );

  return reason.success ? reason.data : null;
}

export type ReasonLine = { content: ReactNode };

/** An unrecognized value can also display as "unknown". Only a reported outcome can mean a change went through. */
const isReportedUnknown = (outcome: CallOutcome, artifact: unknown): boolean =>
  outcome === 'unknown' && field(artifact, 'outcome') === 'unknown';

export function refusalOf(t: ErrorsTranslator, artifact: unknown): ReasonLine {
  const reason = refusalReasonOf(artifact);

  const text =
    reason === null ? null : refusalText(t, reason, refusedModel(artifact));

  return { content: text ?? t('platformRefusal') };
}

export function ReasonParagraph({ content }: ReasonLine) {
  return (
    <p
      data-slot="tool-fallback-reason"
      className="text-muted-foreground ps-7 pe-2 pb-0.5 text-caption"
    >
      {content}
    </p>
  );
}

/** The line under a call of a plugin's action: why it was refused, cut off, or has no known outcome. */
function actionReasonLine(
  t: ErrorsTranslator,
  tChat: ChatTranslator,
  {
    outcome,
    artifact,
    plugin,
  }: { outcome: CallOutcome; artifact: unknown; plugin: string },
): ReasonLine | null {
  if (outcome === 'refused') {
    return { content: actionReasonText(t, refusalReasonOf(artifact), plugin) };
  }
  if (isReportedUnknown(outcome, artifact)) {
    return { content: tChat('tool.localAction.unknown') };
  }

  const interruption = ToolInterruptionSchema.safeParse(
    field(artifact, 'interruption'),
  ).data;

  return interruption === 'stopped' || interruption === 'timed_out'
    ? { content: tChat(`tool.localAction.${interruption}`) }
    : null;
}

export function reasonLine(
  t: ErrorsTranslator,
  tChat: ChatTranslator,
  tAgents: AgentsTranslator,
  {
    outcome,
    artifact,
    server,
    plugin,
    toolName,
    result,
    tokenServer,
    renderAccountLink,
  }: {
    outcome: CallOutcome;
    artifact: unknown;
    server: string | null;
    /** The name of the plugin whose action was called; `null` for any other call. */
    plugin: string | null;
    toolName: string;
    result: unknown;

    tokenServer: boolean;
    renderAccountLink?: (children: ReactNode) => ReactNode;
  },
): ReasonLine | null {
  if (plugin !== null) {
    return actionReasonLine(t, tChat, { outcome, artifact, plugin });
  }

  if (server !== null && isReportedUnknown(outcome, artifact)) {
    return { content: tChat('tool.unknownAction') };
  }

  if (outcome === 'refused' && toolName === CONNECT_SERVER_TOOL) {
    const reason = refusalReasonOf(artifact);
    if (reason === 'unattended') {
      return { content: tChat('tool.connectUnattended') };
    }
    if (reason === 'no_access') {
      return { content: tChat('tool.connectNoAccess') };
    }
  }

  if (outcome === 'refused' && refusalReasonOf(artifact) === 'unattended') {
    return refusalOf(t, artifact);
  }
  if (
    outcome === 'refused' &&
    RECORD_CHANGE_TOOLS.has(toolName) &&
    typeof result === 'string' &&
    result !== ''
  ) {
    return { content: tAgents('recordCard.notSaved', { reason: result }) };
  }
  if (outcome === 'refused') return refusalOf(t, artifact);
  if (outcome === 'interrupted') {
    const interruption = RunInterruptionSchema.safeParse(
      field(artifact, 'interruption'),
    ).data;

    return interruption === undefined
      ? null
      : { content: tChat(`tool.interruption.${interruption}`) };
  }
  if (outcome === 'auth_required') {
    return {
      content: tChat.rich(
        tokenServer ? 'tool.tokenRejected' : 'tool.authRequired',
        {
          server: server ?? toolName,
          link: (chunks) =>
            renderAccountLink ? renderAccountLink(chunks) : chunks,
        },
      ),
    };
  }

  return null;
}

/** A result that is JSON text reads as its value; any other result stays as it is. */
export function parsedResult(result: unknown): unknown {
  if (typeof result !== 'string') return result;

  try {
    const value: unknown = JSON.parse(result);
    return value;
  } catch {
    return result;
  }
}
