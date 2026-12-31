import type { ToolCallMessagePart } from '@assistant-ui/react';
import {
  BanIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleMinusIcon,
  CircleQuestionMarkIcon,
  CircleStopIcon,
  CircleXIcon,
  HandIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  PencilOffIcon,
  UnplugIcon,
  type LucideIcon,
} from 'lucide-react';
import { z } from 'zod';

import {
  CalledActionSchema,
  CONNECT_SERVER_TOOL,
  NOTEPAD_CREATE_TOOL,
  parseDocumentLine,
  ProcedureCallViewSchema,
  PROPOSE_STEPS_TOOL,
  scriptNameOf,
  ToolCallStateSchema,
  ToolOutcomeSchema,
  type ToolOutcome,
} from '@overture-os/contracts';

import { formatListTime, type Formatter } from './formats';
import { toolCallLabels } from './tool-labels';

export const WORKING_GLYPH = { Icon: LoaderCircleIcon, tone: 'text-info' };
export const WAITING_GLYPH = { Icon: HandIcon, tone: 'text-approval' };
/** Display states cover calls waiting for results and completed tool outcomes. */
export type CallOutcome =
  | ToolOutcome
  | 'running'
  | 'background'
  | 'awaiting_confirmation'
  | 'approved'
  | 'connected'
  | 'no_answer';

type OutcomeLook = { Icon: LucideIcon; tone: string; showsResult: boolean };

/** What counts toward the chain failure tally: a tool error, a lost server and a call nobody knows the end of. */
export const FAILED_OUTCOMES: ReadonlySet<CallOutcome> = new Set<CallOutcome>([
  'tool_error',
  'transport_failure',
  'unknown',
]);

export const OUTCOME_LOOK: Record<CallOutcome, OutcomeLook> = {
  running: { ...WORKING_GLYPH, showsResult: false },
  background: { ...WORKING_GLYPH, showsResult: false },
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
    ...WAITING_GLYPH,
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

const ArgLabelsSchema = z.record(z.string(), z.string());
export const RecordedSchema = z.array(z.string()).min(1);
export const MemoryArgsSchema = z.object({ description: z.string() });
const NotepadCreateArgsSchema = z.object({ title: z.string() });

export function notepadTitle(
  toolName: string,
  args: unknown,
  result: unknown,
): string | null {
  if (toolName === NOTEPAD_CREATE_TOOL) {
    return NotepadCreateArgsSchema.safeParse(args).data?.title ?? null;
  }

  return typeof result === 'string'
    ? (parseDocumentLine(result)?.title ?? null)
    : null;
}

/** A field of the part's `artifact`, which assistant-ui types as `unknown`. */
export function field(artifact: unknown, key: string): unknown {
  if (typeof artifact !== 'object' || artifact === null) return undefined;

  const value: unknown = Reflect.get(artifact, key);
  return value;
}

export function textField(artifact: unknown, key: string): string | null {
  const value = field(artifact, key);
  return typeof value === 'string' ? value : null;
}

/**
 * How a call is named (tool-call.md, part 4): its procedure, its saved script, its plugin's action or its catalogue
 * title, with the labels of its arguments. `name` is the row's text when the block has no title of its own.
 */
export function toolCallNaming(
  tools: Parameters<typeof toolCallLabels>[0],
  toolName: string,
  artifact: unknown,
) {
  const procedure = ProcedureCallViewSchema.safeParse(
    field(artifact, 'procedure'),
  ).data;

  const action =
    CalledActionSchema.safeParse(field(artifact, 'action')).data ?? null;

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
    actionTitle: action?.title,
    argLabels: sentLabels.success ? sentLabels.data : undefined,
  });

  return {
    server,
    action,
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
export function outcomeOf(
  { artifact, toolName, approval }: OutcomeSource,
  warn?: (field: string, value: unknown) => void,
): CallOutcome {
  if (approval?.resolution !== undefined) {
    const ownOutcome = field(artifact, 'outcome');
    if (ownOutcome === null || ownOutcome === 'interrupted') return 'no_answer';
  } else if (approval !== undefined && approval.approved === undefined) {
    return 'awaiting_confirmation';
  }

  const state = ToolCallStateSchema.safeParse(field(artifact, 'state'));
  if (!state.success) {
    warn?.('state', field(artifact, 'state'));
    return 'unknown';
  }
  if (state.data === 'requested' || state.data === 'sending') return 'running';
  // An answered request whose call the feed has not re-read yet runs on.
  if (state.data === 'awaiting_confirmation') {
    return approval === undefined ? 'awaiting_confirmation' : 'running';
  }
  if (field(artifact, 'background') === true) return 'background';

  const outcome = ToolOutcomeSchema.safeParse(field(artifact, 'outcome'));
  if (!outcome.success) {
    warn?.('outcome', field(artifact, 'outcome'));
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

export function callTime(
  artifact: unknown,
  createdAt: string,
  format: Formatter,
) {
  const at =
    textField(artifact, 'startedAt') ??
    textField(artifact, 'finishedAt') ??
    createdAt;

  return { at, time: formatListTime(format, at) };
}
