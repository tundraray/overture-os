'use client';

import { type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useFormatter } from 'next-intl';
import { useAuiState, type ToolCallMessagePart } from '@assistant-ui/react';
import {
  BanIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleMinusIcon,
  CircleQuestionMarkIcon,
  CircleStopIcon,
  CircleXIcon,
  KeyRoundIcon,
  PencilOffIcon,
  UnplugIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  CONNECT_SERVER_TOOL,
  NOTEPAD_CREATE_TOOL,
  parseDocumentLine,
  ProcedureCallViewSchema,
  PROPOSE_STEPS_TOOL,
  scriptNameOf,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  ToolCallStateSchema,
  ToolOutcomeSchema,
  ToolRefusalReasonSchema,
  type McpConnection,
  type RecordKind,
  type ToolOutcome,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import { z } from 'zod';
import { agentStatusGlyph } from '@/components/agent-status';
import { useShellServices } from '@/lib/shell/shell-services';
import { refusalText } from '@/features/account/access-texts';
import { type ToolCallArtifact } from '@/features/chat/feed/to-feed';
import type { ErrorsTranslator, Messages } from '@/i18n/catalog';
import { toolCallLabels } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import { logger } from '@/lib/logger';

/**
 * The outcomes of tool-call.md: the finished ones, two of an open call, `background` — a script that outlived its
 * call and still runs — and the web's `approved` — a successful
 * `propose_steps`, which the server ends `success` (turn-context KD-3) — `connected`, a successful
 * `connect_server` (personal-token CC-02), and `no_answer`, a call that ended while its request waited
 * (chat-aui-model MC-6).
 */
export type CallOutcome =
  | ToolOutcome
  | 'running'
  | 'background'
  | 'awaiting_confirmation'
  | 'approved'
  | 'connected'
  | 'no_answer';

type OutcomeLook = { Icon: LucideIcon; tone: string; showsResult: boolean };

/**
 * The outcomes a chain counts as failed (run-activity.md, «С ошибками»; chat-elements AC-10.2): the tool's error and
 * the lost server; a refusal and a rejection are the user's or the rights' answer, not a failure.
 */
export const FAILED_OUTCOMES: ReadonlySet<CallOutcome> = new Set<CallOutcome>([
  'tool_error',
  'transport_failure',
]);

/** Icons and colour roles of the outcomes (tool-call.md, States); the MC-22 texts are `chat.tool.outcome`. */
export const OUTCOME_LOOK: Record<CallOutcome, OutcomeLook> = {
  running: { ...agentStatusGlyph('working'), showsResult: false },
  background: { ...agentStatusGlyph('working'), showsResult: false },
  success: { Icon: CircleCheckIcon, tone: 'text-success', showsResult: true },
  approved: {
    Icon: CircleCheckIcon,
    tone: 'text-success',
    showsResult: false,
  },
  connected: {
    Icon: CircleCheckIcon,
    tone: 'text-success',
    showsResult: false,
  },
  empty: { Icon: CircleIcon, tone: 'text-muted-foreground', showsResult: true },
  tool_error: {
    Icon: CircleXIcon,
    tone: 'text-destructive',
    showsResult: false,
  },
  transport_failure: {
    Icon: UnplugIcon,
    tone: 'text-destructive',
    showsResult: false,
  },
  refused: { Icon: BanIcon, tone: 'text-destructive', showsResult: false },
  auth_required: {
    Icon: KeyRoundIcon,
    tone: 'text-warning',
    showsResult: false,
  },
  awaiting_confirmation: {
    ...agentStatusGlyph('awaiting_confirmation'),
    showsResult: false,
  },
  rejected: {
    Icon: CircleMinusIcon,
    tone: 'text-muted-foreground',
    showsResult: false,
  },
  recorded: {
    Icon: PencilOffIcon,
    tone: 'text-muted-foreground',
    showsResult: false,
  },
  interrupted: {
    Icon: CircleStopIcon,
    tone: 'text-muted-foreground',
    showsResult: false,
  },
  no_answer: {
    Icon: CircleStopIcon,
    tone: 'text-muted-foreground',
    showsResult: false,
  },
  unknown: {
    Icon: CircleQuestionMarkIcon,
    tone: 'text-warning',
    showsResult: false,
  },
};

export const ArgLabelsSchema = z.record(z.string(), z.string());
export const RecordedSchema = z.array(z.string()).min(1);
export const MemoryArgsSchema = z.object({ description: z.string() });
const NotepadCreateArgsSchema = z.object({ title: z.string() });

/**
 * The title of a notepad call's document (self-learning MC-13): `notepad_create`'s argument, the others' first
 * result line; null for the lists and before the result.
 */
export function notepadTitle(
  toolName: string,
  args: unknown,
  result: unknown,
): string | null {
  if (toolName === NOTEPAD_CREATE_TOOL)
    return NotepadCreateArgsSchema.safeParse(args).data?.title ?? null;
  return typeof result === 'string'
    ? (parseDocumentLine(result)?.title ?? null)
    : null;
}

/** Values outside the built contract, each warned about once per page. */
const warnedValues = new Set<string>();

function warnOnce(field: string, value: unknown): void {
  const key = `${field}:${String(value)}`;
  if (warnedValues.has(key)) return;
  warnedValues.add(key);
  logger.warn('[web-feed] tool call carries a value outside the contract', {
    field,
    value: String(value),
  });
}

/** A field of the part's `artifact`, which assistant-ui types as `unknown`. */
export function field(artifact: unknown, key: keyof ToolCallArtifact): unknown {
  if (typeof artifact !== 'object' || artifact === null) return undefined;
  const value: unknown = Reflect.get(artifact, key);
  return value;
}

export function textField(
  artifact: unknown,
  key: keyof ToolCallArtifact,
): string | null {
  const value = field(artifact, key);
  return typeof value === 'string' ? value : null;
}

/** A call row's time (tool-call.md, part 6): its start, else its end, else its message's; `at` is the ISO moment. */
export function useCallTime(artifact: unknown): { at: string; time: string } {
  const messageCreatedAt = useAuiState((s) => s.message.createdAt);
  const format = useFormatter();
  const at =
    textField(artifact, 'startedAt') ??
    textField(artifact, 'finishedAt') ??
    messageCreatedAt.toISOString();
  return { at, time: formatListTime(format, at) };
}

/**
 * How a call is named (tool-call.md, part 4): its procedure, its saved script or its catalogue title, with the labels
 * of its arguments. `name` is the row's text when the block has no title of its own.
 */
export function toolCallNaming(
  tools: Messages['tools'],
  toolName: string,
  artifact: unknown,
) {
  const procedure = ProcedureCallViewSchema.safeParse(
    field(artifact, 'procedure'),
  ).data;
  const server = textField(artifact, 'server');
  const scriptName = scriptNameOf(toolName, server);
  const toolTitle =
    server !== null || scriptName !== null
      ? textField(artifact, 'toolTitle')
      : null;
  const sentLabels = ArgLabelsSchema.safeParse(field(artifact, 'argLabels'));
  const { title: catalogueTitle, args: labels } = toolCallLabels(tools, {
    tool: toolName,
    server,
    toolTitle,
    argLabels: sentLabels.success ? sentLabels.data : undefined,
  });
  return {
    server,
    scriptName,
    toolTitle,
    labels,
    name: procedure?.name ?? scriptName ?? catalogueTitle,
  };
}

/** What a call's outcome is read from: its part as the feed build makes it. */
type OutcomeSource = Pick<
  ToolCallMessagePart,
  'artifact' | 'toolName' | 'approval'
>;

/**
 * The outcome of a call: a call that asked the user reads its request from the library's approval gate — waiting while
 * it is pending, «no answer» once cancelled while the call has no outcome of its own — and everything else from the
 * `artifact` the feed build puts on its part. A value the contract does not hold reads as `unknown` and is warned about
 * once.
 */
export function outcomeOf({
  artifact,
  toolName,
  approval,
}: OutcomeSource): CallOutcome {
  if (approval?.resolution !== undefined) {
    if (
      field(artifact, 'state') !== 'done' ||
      field(artifact, 'outcome') === 'interrupted'
    )
      return 'no_answer';
  } else if (approval !== undefined && approval.approved === undefined) {
    return 'awaiting_confirmation';
  }
  const state = ToolCallStateSchema.safeParse(field(artifact, 'state'));
  if (!state.success) {
    warnOnce('state', field(artifact, 'state'));
    return 'unknown';
  }
  if (state.data === 'requested' || state.data === 'sending') return 'running';
  // An answered request whose call the feed has not re-read yet runs on.
  if (state.data === 'awaiting_confirmation')
    return approval === undefined ? 'awaiting_confirmation' : 'running';
  if (field(artifact, 'background') === true) return 'background';
  const outcome = ToolOutcomeSchema.safeParse(field(artifact, 'outcome'));
  if (!outcome.success) {
    warnOnce('outcome', field(artifact, 'outcome'));
    return 'unknown';
  }
  const builtin = field(artifact, 'server') === null;
  if (outcome.data !== 'success' || !builtin) return outcome.data;
  if (toolName === PROPOSE_STEPS_TOOL) return 'approved';
  if (toolName === CONNECT_SERVER_TOOL) return 'connected';
  return outcome.data;
}

const ConnectArgsSchema = z.object({ server: z.string() });

/** The server a `connect_server` call asks for; null for any other call. */
export function connectServerOf(
  toolName: string,
  server: string | null,
  args: unknown,
): string | null {
  if (server !== null || toolName !== CONNECT_SERVER_TOOL) return null;
  return ConnectArgsSchema.safeParse(args).data?.server ?? null;
}

/** The connections the shell last read (the menu reads them): the feed reads no list of its own (personal-token C3 web). */
export function useKnownConnections(): readonly McpConnection[] {
  const { mcpConnections } = useShellServices();
  return useStore(mcpConnections, (state) => state.rows);
}

const RefusalDetailSchema = z.object({ model: z.string() });

/** The refused model of a refusal by model: `refusalDetail.model` of the result, never the call's arguments. */
export function refusedModel(artifact: unknown): string | null {
  const detail = RefusalDetailSchema.safeParse(
    field(artifact, 'refusalDetail'),
  );
  return detail.success ? detail.data.model : null;
}

export function refusalReasonOf(artifact: unknown): ToolRefusalReason | null {
  const reason = ToolRefusalReasonSchema.safeParse(
    field(artifact, 'refusalReason'),
  );
  return reason.success ? reason.data : null;
}

export type ReasonLine = { content: ReactNode };

/**
 * MC-10 or MC-22 text of a refusal (`refusalText`); a code the catalogue does not hold (or none) reads as
 * the platform's refusal, with nothing of the raw code shown.
 */
export function refusalOf(t: ErrorsTranslator, artifact: unknown): ReasonLine {
  const reason = refusalReasonOf(artifact);
  const text =
    reason === null ? null : refusalText(t, reason, refusedModel(artifact));
  return { content: text ?? t('platformRefusal') };
}

/** The library's start tools: their refusals name the record (MC-16, MC-17; DC-02, RN-06). */
export const LIBRARY_TOOLS = new Set<string>([
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
]);

/**
 * The name a start call gives and the kind it starts (data-model design-agents.md, KD-5): `agent` of
 * `start_agent`, `deepAgent` of `start_deep_agent`; an empty name when the argument is not a string.
 */
export function libraryCallOf(
  toolName: string,
  args: unknown,
): { name: string; kind: RecordKind } {
  const arg = (key: string): string => {
    const value: unknown =
      typeof args === 'object' && args !== null
        ? Reflect.get(args, key)
        : undefined;
    return typeof value === 'string' ? value : '';
  };
  return toolName === START_AGENT_TOOL
    ? { name: arg('agent'), kind: 'agent' }
    : { name: arg('deepAgent'), kind: 'deep_agent' };
}
