'use client';

import { memo } from 'react';
import { useFormatter, useMessages, useTranslations } from 'next-intl';
import { PencilOffIcon } from 'lucide-react';
import {
  useAuiState,
  type ToolCallMessagePartComponent,
} from '@assistant-ui/react';
import {
  ChipRecordSchema,
  MEMORY_TOOLS,
  NOTEPAD_TOOLS,
  PRESENT_TOOL,
  ProcedureCallViewSchema,
  scriptNameOf,
  TRY_SCRIPT_TOOL,
  type ChatRecordTool,
} from '@overture-os/contracts';
import { FadeSlot, StatusGlyph } from '@/components/agent-status';
import { ProcedureProgress } from './procedure-progress';
import { ValueRows } from '@/features/chat/cards/value-rows';
import { presentationSpec } from '@/features/chat/presentation/presentation-spec';
import { PresentationView } from '@/features/chat/presentation/presentation-view';
import { NO_RUN_VALUE, runCodeView } from '@/features/chat/cards/run-code';
import { flatRows, valueRows } from '@/features/chat/cards/value-row-format';
import { isRecordTool } from '@/features/chat/feed/to-feed';
import { toolCallLabels } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/collapsible-root';
import {
  DETAIL_BLOCK_CLASS,
  TIMELINE_ROW_CLASS,
  TimelineChevron,
} from './timeline-row';
import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
  useOpenOnMark,
} from '@/features/chat/feed/search-target';
import {
  ArgLabelsSchema,
  LIBRARY_TOOLS,
  MemoryArgsSchema,
  OUTCOME_LOOK,
  RecordedSchema,
  connectServerOf,
  field,
  notepadTitle,
  outcomeOf,
  textField,
  useKnownConnections,
} from './tool-call-outcome';
import {
  LibraryRefusalLine,
  ReasonParagraph,
  SavedRecordActions,
  parsedResult,
  reasonLine,
  useRecordToolTitle,
} from './tool-call-reason';

/** A record tool's block: the library list is read only here, so other blocks never subscribe to it. */
function RecordToolBlock(props: ToolBlockProps & { toolName: ChatRecordTool }) {
  const title = useRecordToolTitle(props.toolName, props.args, props.artifact);
  return <ToolBlock {...props} title={title} />;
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
  if (toolName === PRESENT_TOOL) {
    const spec = presentationSpec(args, artifact);
    if (spec !== null)
      return <PresentationView spec={spec} callId={toolCallId} />;
  }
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
  const procedure = ProcedureCallViewSchema.safeParse(
    field(artifact, 'procedure'),
  ).data;
  const [open, setOpen] = useOpenOnMark(
    (mark) =>
      mark.callId === callId ||
      procedure?.operations.some(
        (op) => 'callId' in op && op.callId === mark.callId,
      ) === true,
  );
  const markProps = useCallMarkProps(callId);
  const messageCreatedAt = useAuiState((s) => s.message.createdAt);
  const format = useFormatter();
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const { tools } = useMessages();

  const outcome =
    procedure === undefined
      ? outcomeOf(artifact, toolName)
      : procedure.status === 'completed'
        ? 'success'
        : procedure.status === 'incomplete'
          ? 'tool_error'
          : procedure.status === 'stopped'
            ? 'interrupted'
            : 'running';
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
  const toolLabel = procedure?.name ?? title ?? scriptName ?? catalogueTitle;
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
    procedure?.description ??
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
        {procedure !== undefined && (
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {tChat('tool.procedure.progress', {
              done: procedure.operations.filter(
                (op) => op.status === 'completed',
              ).length,
              total: procedure.operations.length,
            })}
          </span>
        )}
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
      {procedure !== undefined && 'reason' in procedure ? (
        <p className="text-muted-foreground px-2 text-xs leading-4 break-words">
          {procedure.reason}
        </p>
      ) : libraryRefusal ? (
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
          {procedure !== undefined && (
            <ProcedureProgress procedure={procedure} />
          )}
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
