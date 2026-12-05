'use client';

import Link from 'next/link';
import { memo, useSyncExternalStore, type ReactNode } from 'react';
import { useFormatter, useMessages, useTranslations } from 'next-intl';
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
  useAuiState,
  type ToolCallMessagePartComponent,
} from '@assistant-ui/react';
import {
  ChipRecordSchema,
  CONNECT_SERVER_TOOL,
  IdSchema,
  LIST_RECORDS_TOOL,
  MEMORY_TOOLS,
  NOTEPAD_CREATE_TOOL,
  NOTEPAD_TOOLS,
  parseDocumentLine,
  PROPOSE_STEPS_TOOL,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  scriptNameOf,
  ToolCallStateSchema,
  TRY_SCRIPT_TOOL,
  ToolOutcomeSchema,
  ToolRefusalReasonSchema,
  type ChatRecordTool,
  type ChipRecord,
  type McpConnection,
  type RecordKind,
  type ToolOutcome,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import { z } from 'zod';
import {
  agentStatusGlyph,
  FadeSlot,
  StatusGlyph,
} from '@/components/agent-status';
import { useCardThread, useRecordNamed } from '@/features/chat/cards/run-card';
import { useLiveRecord } from '@/features/library/record-label';
import { canUseInChat } from '@/features/library/record-rules';
import { useInChat } from '@/features/library/use-in-chat';
import { Button } from '@/components/ui/button';
import { ValueRows } from '@/features/chat/cards/value-rows';
import { ShellLink } from '@/components/shell-link';
import { refusalText } from '@/features/admin/access-texts';
import { mcpApi } from '@/features/admin/mcp-api';
import { NO_RUN_VALUE, runCodeView } from '@/features/chat/cards/run-code';
import { flatRows, valueRows } from '@/features/chat/cards/value-row-format';
import {
  isRecordTool,
  RECORD_CHANGE_TOOLS,
  type ToolCallArtifact,
} from '@/features/chat/feed/to-feed';
import { toolCallLabels } from '@/i18n/builtin-name';
import type {
  AgentsTranslator,
  ChatTranslator,
  ErrorsTranslator,
} from '@/i18n/catalog';
import { formatListTime } from '@/i18n/formats';
import {
  describeRefusal,
  type RefusalText,
} from '@/features/library/library-errors';
import { logger } from '@/lib/logger';
import { ACCOUNT_PATH, recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './collapsible-root';
import {
  DETAIL_BLOCK_CLASS,
  TIMELINE_ROW_CLASS,
  TimelineChevron,
} from './timeline-row';
import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
  useOpenOnMark,
} from '@/features/search/search-target';

/**
 * The outcomes of tool-call.md: the finished ones, two of an open call, and the web's `approved` — a successful
 * `propose_steps`, which the server ends `success` (turn-context KD-3) — and `connected`, a successful
 * `connect_server` (personal-token CC-02).
 */
type CallOutcome =
  ToolOutcome | 'running' | 'awaiting_confirmation' | 'approved' | 'connected';

type OutcomeLook = { Icon: LucideIcon; tone: string; showsResult: boolean };

/** Icons and colour roles of the outcomes (tool-call.md, States); the MC-22 texts are `chat.tool.outcome`. */
const OUTCOME_LOOK: Record<CallOutcome, OutcomeLook> = {
  running: { ...agentStatusGlyph('working'), showsResult: false },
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
  unknown: {
    Icon: CircleQuestionMarkIcon,
    tone: 'text-warning',
    showsResult: false,
  },
};

const ArgLabelsSchema = z.record(z.string(), z.string());
const RecordedSchema = z.array(z.string()).min(1);
const MemoryArgsSchema = z.object({ description: z.string() });
const NotepadCreateArgsSchema = z.object({ title: z.string() });

/**
 * The title of a notepad call's document (self-learning MC-13): `notepad_create`'s argument, the others' first
 * result line; null for the lists and before the result.
 */
function notepadTitle(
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
function field(artifact: unknown, key: keyof ToolCallArtifact): unknown {
  if (typeof artifact !== 'object' || artifact === null) return undefined;
  const value: unknown = Reflect.get(artifact, key);
  return value;
}

function textField(
  artifact: unknown,
  key: keyof ToolCallArtifact,
): string | null {
  const value = field(artifact, key);
  return typeof value === 'string' ? value : null;
}

/**
 * The outcome of a call from the `artifact` toFeed puts on its part. A value the contract does not hold
 * reads as `unknown` and is warned about once.
 */
function outcomeOf(artifact: unknown, toolName: string): CallOutcome {
  const state = ToolCallStateSchema.safeParse(field(artifact, 'state'));
  if (!state.success) {
    warnOnce('state', field(artifact, 'state'));
    return 'unknown';
  }
  if (state.data === 'requested' || state.data === 'sending') return 'running';
  if (state.data === 'awaiting_confirmation') return 'awaiting_confirmation';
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
function connectServerOf(
  toolName: string,
  server: string | null,
  args: unknown,
): string | null {
  if (server !== null || toolName !== CONNECT_SERVER_TOOL) return null;
  return ConnectArgsSchema.safeParse(args).data?.server ?? null;
}

const NO_CONNECTIONS: readonly McpConnection[] = [];

/** The connections the shell last read (the menu reads them): the feed reads no list of its own (personal-token C3 web). */
function useKnownConnections(): readonly McpConnection[] {
  return useSyncExternalStore(
    mcpApi.onConnectionsRead,
    mcpApi.lastRead,
    () => NO_CONNECTIONS,
  );
}

const RefusalDetailSchema = z.object({ model: z.string() });

/** The refused model of a refusal by model: `refusalDetail.model` of the result, never the call's arguments. */
function refusedModel(artifact: unknown): string | null {
  const detail = RefusalDetailSchema.safeParse(
    field(artifact, 'refusalDetail'),
  );
  return detail.success ? detail.data.model : null;
}

function refusalReasonOf(artifact: unknown): ToolRefusalReason | null {
  const reason = ToolRefusalReasonSchema.safeParse(
    field(artifact, 'refusalReason'),
  );
  return reason.success ? reason.data : null;
}

type ReasonLine = { content: ReactNode };

/**
 * MC-10 or MC-22 text of a refusal (`refusalText`); a code the catalogue does not hold (or none) reads as
 * the platform's refusal, with nothing of the raw code shown.
 */
function refusalOf(t: ErrorsTranslator, artifact: unknown): ReasonLine {
  const reason = refusalReasonOf(artifact);
  const text =
    reason === null ? null : refusalText(t, reason, refusedModel(artifact));
  return { content: text ?? t('platformRefusal') };
}

/** The library's start tools: their refusals name the record (MC-16, MC-17; DC-02, RN-06). */
const LIBRARY_TOOLS = new Set<string>([
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
]);

/**
 * The name a start call gives and the kind it starts (data-model design-agents.md, KD-5): `agent` of
 * `start_agent`, `deepAgent` of `start_deep_agent`; an empty name when the argument is not a string.
 */
function libraryCallOf(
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

function ReasonParagraph({ content }: ReasonLine) {
  return (
    <p
      data-slot="tool-fallback-reason"
      className="text-muted-foreground ps-7 pe-2 pb-0.5 text-xs leading-4"
    >
      {content}
    </p>
  );
}

const LINK_CLASS = 'text-foreground underline underline-offset-2';

/**
 * The refusal line of a library call: the MC-16 / MC-17 text with "Open" to the page of the record its name
 * starts, found in the library list, which also says whose it is. A refusal without a library text
 * (`model_not_connected`, `invalid_arguments`) and a call no record answers — a temporary agent — keep the
 * general line.
 */
function LibraryRefusalLine({
  toolName,
  args,
  artifact,
}: {
  toolName: string;
  args: unknown;
  artifact: unknown;
}) {
  const t = useTranslations('errors');
  const call = libraryCallOf(toolName, args);
  const live = useRecordNamed(call.kind, call.name);
  const refusal: RefusalText | null =
    live == null
      ? null
      : describeRefusal(t, refusalReasonOf(artifact), {
          tool: toolName,
          kind: call.kind,
          model: refusedModel(artifact),
          recordId: live.id,
          own: live.mine,
        });
  if (refusal === null) return <ReasonParagraph {...refusalOf(t, artifact)} />;
  const { action } = refusal;
  return (
    <ReasonParagraph
      content={
        <>
          {refusal.text}
          {action !== null ? (
            <>
              {' '}
              <ShellLink
                href={recordPath(action.recordId)}
                className={LINK_CLASS}
              >
                {action.label}
              </ShellLink>
            </>
          ) : null}
        </>
      }
    />
  );
}

/**
 * MC-23: a record tool's block names its record — "Read “{name}”", "Create “{name}”" — by the name the feed
 * knows, else by the live library list; a record known by neither reads by the catalogue's title.
 */
function useRecordToolTitle(
  toolName: ChatRecordTool,
  args: unknown,
  artifact: unknown,
): string | null {
  const t = useTranslations('agents.recordTool');
  const recordId = IdSchema.safeParse(
    typeof args === 'object' && args !== null
      ? Reflect.get(args, 'recordId')
      : undefined,
  );
  const live = useLiveRecord(recordId.success ? recordId.data : null);
  if (toolName === LIST_RECORDS_TOOL) return t(LIST_RECORDS_TOOL);
  const name = textField(artifact, 'recordName') ?? live?.name ?? null;
  return name === null ? null : t(toolName, { name });
}

/**
 * tool-call.md, «Запись библиотеки»: a record an approved card created or changed — "Use in chat" puts it as a chip into
 * this conversation's field when the chat can start it, "Open" goes to its page (feed-widgets KD-5, AC-05.4).
 */
function SavedRecordActions({ record }: { record: ChipRecord }) {
  const tLibrary = useTranslations('library');
  const inChat = useInChat();
  const thread = useCardThread();
  const live = useLiveRecord(record.id);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {live != null && canUseInChat(live) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => inChat({ record }, thread)}
        >
          {tLibrary('row.useInChat')}
        </Button>
      )}
      <ShellLink
        href={recordPath(record.id)}
        className={cn(LINK_CLASS, 'rounded-sm text-sm leading-5')}
      >
        {tLibrary('open')}
      </ShellLink>
    </div>
  );
}

/** A record tool's block: the library list is read only here, so other blocks never subscribe to it. */
function RecordToolBlock(props: ToolBlockProps & { toolName: ChatRecordTool }) {
  const title = useRecordToolTitle(props.toolName, props.args, props.artifact);
  return <ToolBlock {...props} title={title} />;
}

/**
 * The line under the header, shown even when collapsed: the refusal reason (MC-22), or the MC-10 way to
 * sign in to the server's account; other outcomes have none. A library call's refusal is `LibraryRefusalLine`.
 * A record tool that changes a record reads its refusal as "Not saved:" and the platform's text as is (KD-4),
 * except an `unattended` one.
 */
function reasonLine(
  t: ErrorsTranslator,
  tChat: ChatTranslator,
  tAgents: AgentsTranslator,
  {
    outcome,
    artifact,
    server,
    toolName,
    result,
    tokenServer,
  }: {
    outcome: CallOutcome;
    artifact: unknown;
    server: string;
    toolName: string;
    result: unknown;
    /** The call's MCP server works with personal tokens: a rejected token reads MC-45 instead of MC-10. */
    tokenServer: boolean;
  },
): ReasonLine | null {
  // CC-03: a `connect_server` refusal names who could not answer, or the server the employee has no access to.
  if (outcome === 'refused' && toolName === CONNECT_SERVER_TOOL) {
    const reason = refusalReasonOf(artifact);
    if (reason === 'unattended')
      return { content: tChat('tool.connectUnattended') };
    if (reason === 'no_access')
      return { content: tChat('tool.connectNoAccess') };
  }
  // A schedule's run had no one to confirm the change: MC-2 for a record tool too, nothing was attempted (IM-03).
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
  if (outcome === 'auth_required') {
    return {
      content: tChat.rich(
        tokenServer ? 'tool.tokenRejected' : 'tool.authRequired',
        {
          server,
          link: (chunks) => (
            <Link href={ACCOUNT_PATH} className={LINK_CLASS}>
              {chunks}
            </Link>
          ),
        },
      ),
    };
  }
  return null;
}

/** A result that is JSON text reads as its value; any other result stays as it is. */
function parsedResult(result: unknown): unknown {
  if (typeof result !== 'string') return result;
  try {
    const value: unknown = JSON.parse(result);
    return value;
  } catch {
    return result;
  }
}

/**
 * One tool call as tool-call.md draws it: a borderless row of outcome icon, tool, technical name or
 * description, outcome text and time; the refusal reason under it even when collapsed; when expanded, a
 * details block with the arguments as rows with their JSON disclosure
 * and, for a finished call with a result, the result — as rows when it is a flat object. Decisions are
 * not taken here — the waiting stack does that (feed-widgets KD-5).
 */
const ToolFallbackImpl: ToolCallMessagePartComponent = ({
  toolCallId,
  toolName,
  args,
  argsText,
  result,
  artifact,
}) => {
  const props = {
    callId: toolCallId,
    toolName,
    args,
    argsText,
    result,
    artifact,
  };
  return isRecordTool(toolName) ? (
    <RecordToolBlock {...props} toolName={toolName} />
  ) : (
    <ToolBlock {...props} />
  );
};

type ToolBlockProps = {
  /** The call's id: an opened search match finds the block by it (KD-7). */
  callId: string;
  toolName: string;
  args: unknown;
  argsText: string;
  result: unknown;
  artifact: unknown;
  /** The block's own title (a record tool's, MC-23); the catalogue's or the server's when absent or null. */
  title?: string | null;
};

function ToolBlock({
  callId,
  toolName,
  args,
  argsText,
  result,
  artifact,
  title,
}: ToolBlockProps) {
  // The block an opened search match points at is expanded and marked (search-result.md, the match target).
  const [open, setOpen] = useOpenOnMark((mark) => mark.callId === callId);
  const markProps = useCallMarkProps(callId);
  const messageCreatedAt = useAuiState((s) => s.message.createdAt);
  const format = useFormatter();
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const { tools } = useMessages();

  const outcome = outcomeOf(artifact, toolName);
  const look = OUTCOME_LOOK[outcome];
  const outcomeText = tChat(`tool.outcome.${outcome}`);
  const server = textField(artifact, 'server');
  const connections = useKnownConnections();
  const connectServer = connectServerOf(toolName, server, args);
  /** CC-02: the expanded row shows the asked server's address beside its name, when the shell knows it. */
  const connectUrl =
    connectServer === null
      ? undefined
      : connections.find((row) => row.server === connectServer)?.url;
  const scriptName = scriptNameOf(toolName, server);
  const trial = server === null && toolName === TRY_SCRIPT_TOOL;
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
  const toolLabel = title ?? scriptName ?? catalogueTitle;
  const runCode = runCodeView(
    {
      tool: toolName,
      server,
      args,
      scriptCode: textField(artifact, 'scriptCode'),
    },
    tools,
  );
  const memoryDescription =
    server === null && MEMORY_TOOLS.some((name) => name === toolName)
      ? (MemoryArgsSchema.safeParse(args).data?.description ?? null)
      : null;
  const documentTitle =
    server === null && NOTEPAD_TOOLS.some((name) => name === toolName)
      ? notepadTitle(toolName, args, result)
      : null;
  /** The technical part of a titled MCP tool, or the bare server of an untitled one (tool-call.md, part 4). */
  const technicalName =
    server === null
      ? null
      : toolTitle !== null && scriptName === null
        ? `${toolName} · ${server}`
        : server;
  /**
   * The part after the tool in the row: a code run's description (code-execution UXRD, KD-4) or draft name, a
   * saved script's "agent script · {description}" (self-learning KD-4), a memory call's record description or a
   * notepad call's document title (self-learning MC-13), a file tool's file name (conversation-files CF-07), or
   * «name · server» of a titled MCP tool; without a title the server alone.
   */
  const detail =
    (scriptName !== null && toolTitle !== null
      ? tChat('tool.savedScript', { description: toolTitle })
      : null) ??
    runCode?.description ??
    memoryDescription ??
    documentTitle ??
    textField(artifact, 'fileName') ??
    connectServer ??
    technicalName;
  const at =
    textField(artifact, 'startedAt') ??
    textField(artifact, 'finishedAt') ??
    messageCreatedAt.toISOString();
  const time = formatListTime(format, at);
  // The library line reads the library list from the shell, so other blocks never mount it.
  const libraryRefusal = outcome === 'refused' && LIBRARY_TOOLS.has(toolName);
  const reason = libraryRefusal
    ? null
    : reasonLine(t, tChat, tAgents, {
        outcome,
        artifact,
        server: server ?? toolName,
        toolName,
        result,
        tokenServer:
          server !== null &&
          connections.some(
            (row) => row.server === server && row.mode === 'token',
          ),
      });
  /** A code run that returned nothing shows «—» in place of its end (KD-5). */
  const shownResult =
    runCode !== null && (result === undefined || result === '')
      ? NO_RUN_VALUE
      : result;
  const resultText =
    look.showsResult && shownResult !== undefined
      ? typeof shownResult === 'string'
        ? shownResult
        : JSON.stringify(shownResult, null, 2)
      : null;
  /** A successful code run's printed lines under its end (KD-3); absent when the script printed nothing. */
  const output =
    runCode !== null && look.showsResult ? textField(artifact, 'output') : null;
  /** MC-10: the tools a code run in a training tree recorded and did not send; no line when there were none. */
  const recorded =
    RecordedSchema.safeParse(field(artifact, 'recorded')).data ?? null;
  const savedRecord =
    ChipRecordSchema.safeParse(field(artifact, 'savedRecord')).data ?? null;

  return (
    <Collapsible
      data-slot="tool-fallback-root"
      data-outcome={outcome}
      {...markProps}
      open={open}
      onOpenChange={setOpen}
      className={cn('w-full', SEARCH_MARK_CLASS)}
    >
      <CollapsibleTrigger
        data-slot="tool-fallback-trigger"
        aria-label={tChat('tool.trigger', {
          tool: toolLabel,
          outcome: outcomeText,
          time,
        })}
        className={TIMELINE_ROW_CLASS}
      >
        <FadeSlot swapKey={outcome} className={look.tone}>
          <StatusGlyph Icon={look.Icon} spinning={outcome === 'running'} />
        </FadeSlot>
        <span
          className={cn('min-w-0 truncate', scriptName !== null && 'font-mono')}
          title={toolLabel}
        >
          {toolLabel}
        </span>
        {detail !== null ? (
          <span
            data-slot="tool-fallback-detail"
            title={detail}
            className={cn(
              'text-subtle-foreground min-w-0 shrink-[2] truncate text-xs',
              (detail === technicalName || detail === connectServer || trial) &&
                'font-mono',
            )}
          >
            {detail}
          </span>
        ) : null}
        {/* Below 768 px the outcome text and the time give their place to the tool's name: the outcome icon
            stays, and the row's accessible name keeps both. */}
        <span className="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap max-md:hidden">
          <span aria-hidden>·</span>
          <span className={look.tone}>{outcomeText}</span>
          <span aria-hidden>·</span>
          <time dateTime={at} className="tabular-nums">
            {time}
          </time>
        </span>
        <TimelineChevron />
      </CollapsibleTrigger>
      {libraryRefusal ? (
        <LibraryRefusalLine
          toolName={toolName}
          args={args}
          artifact={artifact}
        />
      ) : reason !== null ? (
        <ReasonParagraph {...reason} />
      ) : null}
      <CollapsibleContent
        data-slot="tool-fallback-content"
        className={cn(
          'overflow-hidden',
          'data-open:animate-collapsible-down data-closed:animate-collapsible-up [--tw-duration:var(--duration-normal)]',
        )}
      >
        <div className={DETAIL_BLOCK_CLASS}>
          <ValueRows
            label={tChat('tool.arguments')}
            rows={
              runCode?.rows ??
              valueRows(
                connectUrl === undefined
                  ? args
                  : { server: connectServer, url: connectUrl },
                labels,
              )
            }
            script={runCode?.script}
            raw={argsText}
            disclosure
            density="data"
          />
          {resultText !== null ? (
            <ValueRows
              label={tChat('tool.result')}
              rows={flatRows(parsedResult(shownResult))}
              raw={resultText}
              disclosure={false}
              density="data"
            />
          ) : null}
          {output !== null && output !== '' ? (
            <ValueRows
              label={tChat('tool.scriptOutput')}
              rows={null}
              raw={output}
              disclosure={false}
              density="data"
            />
          ) : null}
          {recorded !== null ? (
            <p className="text-muted-foreground flex items-start gap-1.5 text-xs leading-4">
              <PencilOffIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {tChat('tool.recordedLine')}{' '}
                <span className="font-mono">{recorded.join(', ')}</span>
              </span>
            </p>
          ) : null}
          {savedRecord !== null ? (
            <SavedRecordActions record={savedRecord} />
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export const ToolFallback = memo(ToolFallbackImpl);
ToolFallback.displayName = 'ToolFallback';
