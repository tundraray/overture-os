'use client';
import { useMemo, type ReactNode } from 'react';
import { Collapsible } from '@base-ui/react/collapsible';
import { useFormatter, useMessages, useTranslations } from 'use-intl';
import { PencilOffIcon } from 'lucide-react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import {
  ASK_USER_TOOL,
  ChipRecordSchema,
  CliToolSchema,
  FileSummarySchema,
  MEMORY_TOOLS,
  NOTEPAD_TOOLS,
  TRY_SCRIPT_TOOL,
  ProcedureCallViewSchema,
  type ChipRecord,
  type FileSummary,
  type ToolSource,
  type McpConnection,
  type ProcedureCallView,
} from '@overture-os/contracts';
import { SourceChips } from './source-link';
import { FadeSlot, StatusGlyph } from './status-glyph';
import { cn } from './utils';
import { ValueRows } from './value-rows';
import { NO_RUN_VALUE, runCodeView } from './run-code';
import { flatRows, valueRows } from './value-row-format';
import {
  DETAIL_BLOCK_CLASS,
  TIMELINE_ROW_CLASS,
  TimelineChevron,
} from './timeline-row';
import {
  MemoryArgsSchema,
  OUTCOME_LOOK,
  RecordedSchema,
  connectServerOf,
  field,
  notepadTitle,
  outcomeOf,
  textField,
  toolCallNaming,
  callTime,
  type CallOutcome,
} from './tool-outcome';
import { diffFileEdit, type LineDiff } from './documents/line-diff';
import { DiffSummary, FileEdit } from './documents/text-diff';
import { FolderResultView } from './folder-result-view';
import { hasMessage } from './has-message';
import {
  codeRow,
  commandOf,
  fileEditOf,
  folderResultOf,
} from './project-folder-call';
import { pluginName } from './plugin-action';
import { parsedResult, reasonLine, ReasonParagraph } from './tool-reason';

/** How a call reads when its details are not the plain arguments and result: the row of a CLI's call. */
export type CallView = {
  title: string | null;
  /** What the call is about, after the title; `code` — a path, a command or a tool's name. */
  subject: { text: string; code: boolean } | null;
  /** The outcome in the row's own words; null — the general words. */
  outcomeText: string | null;
  /** The outcome whose sign the row carries; null — the one of the call. */
  look: CallOutcome | null;
  /** How many lines the call changes; null — it changes no text. */
  changes: Pick<LineDiff, 'added' | 'removed'> | null;
  /** What stands under the row also while it is folded. */
  note: ReactNode;
  details: ReactNode;
};

/** The calls that ask the user a question. */
const QUESTION_TOOLS: ReadonlySet<string> = new Set([
  ASK_USER_TOOL,
  CliToolSchema.enum.cli_question,
]);

export type ToolBlockProps = {
  callId: string;
  toolName: string;
  args: unknown;
  argsText: string;
  result: unknown;
  artifact: unknown;
  /** The approval gate of a call that asked the user (`outcomeOf`). */
  approval: ToolCallMessagePartProps['approval'];

  title?: string | null;

  procedure?: ProcedureCallView;

  view?: CallView;
};

type ToolProgressProps = ToolBlockProps & {
  createdAt: string;
  renderFile: (file: FileSummary) => ReactNode;
  connections?: readonly McpConnection[];
  root?: Collapsible.Root.Props;
  sources: readonly ToolSource[];
  renderProcedure?: (procedure: ProcedureCallView) => ReactNode;
  renderSavedRecord?: (record: ChipRecord) => ReactNode;
  libraryRefusal?: ReactNode;
  renderAccountLink?: (children: ReactNode) => ReactNode;
  warn?: (field: string, value: unknown) => void;
};

export function ToolProgressRow({
  callId,
  toolName,
  args,
  argsText,
  result,
  artifact,
  approval,
  title,
  procedure: explicitProcedure,
  view,
  createdAt,
  renderFile,
  connections = [],
  root,
  sources,
  renderProcedure,
  renderSavedRecord,
  libraryRefusal,
  renderAccountLink,
  warn,
}: ToolProgressProps) {
  const procedure =
    explicitProcedure ??
    ProcedureCallViewSchema.safeParse(field(artifact, 'procedure')).data;
  // The block an opened search match points at is expanded and marked (search-result.md, the match target).
  const { tools, common, chat } = useMessages();
  const { server, action, scriptName, toolTitle, labels, name } =
    toolCallNaming(tools, toolName, artifact);
  const plugin =
    action === null ? null : pluginName(common.builtinNames, action.plugin);
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const tFormats = useTranslations('formats');
  const tDiff = useTranslations('common.textDiff');
  const isAction = action !== null;
  const edit = useMemo(() => {
    const change = isAction ? fileEditOf(toolName, args) : null;
    return change === null
      ? null
      : { path: change.path, diff: diffFileEdit(change.replace, change.text) };
  }, [isAction, toolName, args]);
  const command = isAction ? commandOf(toolName, args) : null;

  const outcome =
    procedure === undefined
      ? outcomeOf({ artifact, toolName, approval }, warn)
      : procedure.status === 'completed'
        ? 'success'
        : procedure.status === 'incomplete'
          ? 'tool_error'
          : procedure.status === 'stopped'
            ? 'interrupted'
            : 'running';
  const look = OUTCOME_LOOK[view?.look ?? outcome];

  const outcomeText =
    view?.outcomeText ??
    (outcome === 'awaiting_confirmation' && QUESTION_TOOLS.has(toolName)
      ? tAgents('question.receipt.waiting')
      : tChat(`tool.outcome.${outcome}`));
  const connectServer = connectServerOf(toolName, server, args);

  const connectUrl =
    connectServer === null
      ? undefined
      : connections.find((row) => row.server === connectServer)?.url;
  const trial = server === null && toolName === TRY_SCRIPT_TOOL;
  // A record tool's own title; a record tool runs no procedure and no script.
  const toolLabel = view?.title ?? title ?? name;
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

  const changes = view === undefined ? (edit?.diff ?? null) : view.changes;
  const detail =
    view?.subject?.text ??
    procedure?.description ??
    plugin ??
    (scriptName !== null && toolTitle !== null
      ? tChat('tool.savedScript', { description: toolTitle })
      : null) ??
    runCode?.description ??
    memoryDescription ??
    documentTitle ??
    textField(artifact, 'fileName') ??
    connectServer ??
    technicalName;
  const format = useFormatter();
  const { at, time } = callTime(artifact, createdAt, format);
  // The library line reads the library list from the shell, so other blocks never mount it.
  const refusal = outcome === 'refused' ? libraryRefusal : null;
  const reason = refusal
    ? null
    : reasonLine(t, tChat, tAgents, {
        outcome,
        artifact,
        server,
        plugin,
        toolName,
        result,
        renderAccountLink,
        tokenServer:
          server !== null &&
          connections.some(
            (row) => row.server === server && row.mode === 'token',
          ),
      });

  const folderResult =
    isAction && (look.showsResult || outcome === 'tool_error')
      ? folderResultOf(toolName, look.showsResult, result)
      : null;
  const shownResult =
    runCode !== null && (result === undefined || result === '')
      ? NO_RUN_VALUE
      : result;
  const resultText =
    view === undefined &&
    look.showsResult &&
    folderResult === null &&
    shownResult !== undefined
      ? typeof shownResult === 'string'
        ? shownResult
        : JSON.stringify(shownResult, null, 2)
      : null;

  const output =
    runCode !== null && look.showsResult ? textField(artifact, 'output') : null;
  /** A training trial lists the tools it recorded. */
  const recorded =
    RecordedSchema.safeParse(field(artifact, 'recorded')).data ?? null;
  /** What the user answered to the card of a plugin's action or of a CLI's permission. */
  const decision = textField(artifact, 'decision');
  const savedRecord =
    ChipRecordSchema.safeParse(field(artifact, 'savedRecord')).data ?? null;
  /** A saved file has its own row. Other returned files open in the call details. */
  const file =
    FileSummarySchema.safeParse(field(artifact, 'file')).data ?? null;
  const sourceCount =
    sources.length > 0
      ? tFormats('sourceCount', { count: sources.length })
      : null;

  return (
    <Collapsible.Root
      data-slot="tool-fallback-root"
      data-outcome={outcome}
      data-call-id={callId}
      {...root}
      className={cn('w-full', root?.className)}
    >
      <Collapsible.Trigger
        data-slot="tool-fallback-trigger"
        aria-label={[
          tChat('tool.trigger', {
            tool: toolLabel,
            // A code run's name and what a CLI's call is about: calls going at once sound different.
            outcome: [
              view?.subject?.text ?? runCode?.description ?? null,
              outcomeText,
            ]
              .filter((text) => text !== null)
              .join(', '),
            time,
          }),
          ...(changes === null
            ? []
            : [
                tDiff('summary', {
                  added: changes.added,
                  removed: changes.removed,
                }),
              ]),
          ...(sourceCount === null ? [] : [sourceCount]),
        ].join(', ')}
        className={TIMELINE_ROW_CLASS}
      >
        <FadeSlot swapKey={outcome} className={look.tone}>
          <StatusGlyph
            Icon={look.Icon}
            spinning={outcome === 'running' || outcome === 'background'}
          />
        </FadeSlot>
        <span
          className={cn('min-w-0 truncate', scriptName !== null && 'font-mono')}
          title={toolLabel}
        >
          {toolLabel}
        </span>
        {procedure !== undefined && (
          <span className="text-muted-foreground shrink-0 text-caption tabular-nums">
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
              'text-subtle-foreground min-w-0 shrink-[999] truncate text-caption',
              (view === undefined
                ? detail === technicalName || detail === connectServer || trial
                : view.subject?.code === true) && 'font-mono',
            )}
          >
            {detail}
          </span>
        ) : null}
        {changes !== null && (
          <DiffSummary added={changes.added} removed={changes.removed} />
        )}
        {/* Below 768 px the outcome text and the time give their place to the tool's name: the outcome icon
            stays, and the row's accessible name keeps both. */}
        <span className="flex shrink-0 items-center gap-1 text-caption whitespace-nowrap max-md:hidden">
          <span aria-hidden>·</span>
          <span className={look.tone}>{outcomeText}</span>
          {sourceCount !== null && (
            <>
              <span aria-hidden>·</span>
              <span data-slot="tool-call-source-count">{sourceCount}</span>
            </>
          )}
          <span aria-hidden>·</span>
          <time dateTime={at} className="tabular-nums">
            {time}
          </time>
        </span>
        <TimelineChevron />
      </Collapsible.Trigger>
      {view !== undefined ? (
        view.note
      ) : procedure !== undefined && 'reason' in procedure ? (
        <p className="text-muted-foreground px-2 text-caption break-words">
          {procedure.reason}
        </p>
      ) : refusal ? (
        refusal
      ) : reason !== null ? (
        <ReasonParagraph {...reason} />
      ) : null}
      <Collapsible.Panel
        data-slot="tool-fallback-content"
        className={cn(
          'overflow-hidden',
          'data-open:animate-collapsible-down data-closed:animate-collapsible-up [--tw-duration:var(--duration-normal)]',
        )}
      >
        <div className={DETAIL_BLOCK_CLASS}>
          <SourceChips sources={sources} />
          {file !== null && renderFile(file)}
          {procedure !== undefined && renderProcedure?.(procedure)}
          {view?.details ?? (
            <ValueRows
              label={tChat('tool.arguments')}
              rows={
                runCode?.rows ??
                (edit !== null
                  ? [codeRow('path', edit.path, labels)]
                  : command !== null
                    ? [codeRow('command', command, labels)]
                    : valueRows(
                        connectUrl === undefined
                          ? args
                          : { server: connectServer, url: connectUrl },
                        labels,
                      ))
              }
              script={runCode?.script}
              raw={argsText}
              disclosure
              density="data"
            />
          )}
          {hasMessage(chat.tool.decision, decision) && (
            <p className="text-muted-foreground text-caption">
              {tChat(`tool.decision.${decision}`)}
            </p>
          )}
          {edit !== null && (
            <FileEdit
              diff={edit.diff}
              aria-label={edit.path}
              tabIndex={0}
              className="max-h-80 overflow-auto rounded-md"
            />
          )}
          {folderResult !== null && <FolderResultView result={folderResult} />}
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
            <p className="text-muted-foreground flex items-start gap-1.5 text-caption">
              <PencilOffIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {tChat('tool.recordedLine')}{' '}
                <span className="font-mono">{recorded.join(', ')}</span>
              </span>
            </p>
          ) : null}
          {savedRecord !== null && renderSavedRecord?.(savedRecord)}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
