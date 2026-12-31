'use client';

import {
  useAuiState,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react';
import { Collapsible } from '@base-ui/react/collapsible';
import { PencilOffIcon } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useFormatter, useMessages, useTranslations } from 'use-intl';
import { useShallow } from 'zustand/react/shallow';

import { cliStepsOf, procedureOf } from '@overture-os/client';
import {
  ACCOUNT_PATH,
  ASK_USER_TOOL,
  ChipRecordSchema,
  CliToolSchema,
  FileSummarySchema,
  MEMORY_TOOLS,
  NOTEPAD_TOOLS,
  TRY_SCRIPT_TOOL,
  type ProcedureCallView,
} from '@overture-os/contracts';

import {
  diffFileEdit,
  DiffSummary,
  FileEdit,
  type LineDiff,
} from '../../../documents';
import {
  codeRow,
  commandOf,
  DETAIL_BLOCK_CLASS,
  FadeSlot,
  fileEditOf,
  folderResultOf,
  FolderResultView,
  parsedResult,
  reasonLine,
  ReasonParagraph,
  SourceChips,
  StatusGlyph,
  TIMELINE_ROW_CLASS,
  TimelineChevron,
  ValueRows,
} from '../../../elements';
import {
  AppLink,
  callTime,
  cn,
  connectServerOf,
  field,
  flatRows,
  hasMessage,
  MemoryArgsSchema,
  NO_RUN_VALUE,
  notepadTitle,
  OUTCOME_LOOK,
  outcomeOf,
  pluginName,
  RecordedSchema,
  runCodeView,
  textField,
  toolCallNaming,
  valueRows,
  type CallOutcome,
} from '../../../lib';
import { SEARCH_MARK_CLASS } from '../../../shared';
import { toolSourceOf } from '../content/source-link';
import { useCallMarkProps, useOpenOnMark } from '../feed/search-target';

import { CallFile } from './call-file';
import { ProcedureProgress } from './procedure-progress';
import {
  LIBRARY_TOOLS,
  useKnownConnections,
  useWarnUnknownToolValue,
} from './tool-call-outcome';
import { LibraryRefusalLine, SavedRecordActions } from './tool-call-reason';

/** How a call reads when its details are not the plain arguments and result: the row of a CLI's call. */
export type CallView = {
  /** The row's name; absent — the call's own. */
  title?: string;
  /** What the call is about, after the title; `code` — a path, a command or a tool's name. */
  subject?: { text: string; code: boolean };
  /** The outcome in the row's own words; absent — the general words. */
  outcomeText?: string;
  /** The outcome whose sign the row carries; absent — the one of the call. */
  look?: CallOutcome;
  /** How many lines the call changes; absent — it changes no text. */
  changes?: Pick<LineDiff, 'added' | 'removed'>;
  /** What stands under the row also while it is folded. */
  note?: ReactNode;
  details: ReactNode;
};

const PROCEDURE_OUTCOME: Record<ProcedureCallView['status'], CallOutcome> = {
  pending: 'running',
  running: 'running',
  completed: 'success',
  incomplete: 'tool_error',
  stopped: 'interrupted',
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
  /** A record tool's own title; null — the record is not known, so the row reads by the call's name. */
  title?: string | null;
  /** The words and the details of a CLI's call. */
  view?: CallView;
};

function technicalNameOf(
  server: string | null,
  toolName: string,
  toolTitle: string | null,
  scriptName: string | null,
): string | null {
  if (server === null) return null;

  return toolTitle !== null && scriptName === null
    ? `${toolName} · ${server}`
    : server;
}

const resultTextOf = (result: unknown): string =>
  typeof result === 'string' ? result : JSON.stringify(result, null, 2);

/** What stands under the row also while it is folded: the view's note, else why the call did not go through. */
function foldedNote(
  view: CallView | undefined,
  procedure: ProcedureCallView | null,
  refusal: ReactNode,
  reason: ReturnType<typeof reasonLine>,
): ReactNode {
  if (view !== undefined) return view.note;
  if (procedure !== null && 'reason' in procedure) {
    return (
      <p className="text-muted-foreground px-2 text-caption break-words">
        {procedure.reason}
      </p>
    );
  }
  if (refusal !== null) return refusal;

  return reason === null ? null : <ReasonParagraph {...reason} />;
}

/** The link to the user's connected accounts inside a reason's text. */
const accountLink = (children: ReactNode): ReactNode => (
  <AppLink
    href={ACCOUNT_PATH}
    className="text-foreground underline underline-offset-2"
  >
    {children}
  </AppLink>
);

/**
 * The sources of a call: the `source` parts right after it in its turn's message. The row subscribes to those parts
 * only, so another call's progress does not re-render it.
 */
function useCallSources(callId: string) {
  const parts = useAuiState(
    useShallow((s) =>
      s.message.parts.filter((part) => Reflect.get(part, 'callId') === callId),
    ),
  );

  return useMemo(
    () => parts.flatMap((part) => toolSourceOf(part) ?? []),
    [parts],
  );
}

/** The root props of a call's row: the mark of an opened search match, which also opens the row that holds it. */
function useMarkedRoot(
  { callId, artifact }: Pick<ToolBlockProps, 'callId' | 'artifact'>,
  procedure: ProcedureCallView | null,
) {
  const [open, setOpen] = useOpenOnMark(
    (mark) =>
      mark.callId === callId ||
      procedure?.operations.some(
        (op) => 'callId' in op && op.callId === mark.callId,
      ) === true ||
      cliStepsOf({ artifact }).some(
        (step) => step.type === 'tool-call' && step.toolCallId === mark.callId,
      ),
  );

  return { ...useCallMarkProps(callId), open, onOpenChange: setOpen };
}

/** A call's row and, under it, its details: a tool's, a procedure's with the status of each operation, or a CLI's. */
export function ToolBlock({
  callId,
  toolName,
  args,
  argsText,
  result,
  artifact,
  approval,
  title,
  view,
}: ToolBlockProps) {
  const procedure = procedureOf({ toolName, args, artifact });
  const root = useMarkedRoot({ callId, artifact }, procedure);
  const sources = useCallSources(callId);
  const connections = useKnownConnections();
  const createdAt = useAuiState((s) => s.message.createdAt.toISOString());
  const warn = useWarnUnknownToolValue();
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
    procedure === null
      ? outcomeOf({ artifact, toolName, approval }, warn)
      : PROCEDURE_OUTCOME[procedure.status];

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
  const technicalName = technicalNameOf(
    server,
    toolName,
    toolTitle,
    scriptName,
  );

  const changes = view === undefined ? edit?.diff : view.changes;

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

  /** The arguments as rows: a file edit's path, a command, else the values themselves. */
  const argumentRows = () => {
    if (edit !== null) return [codeRow('path', edit.path, labels)];

    if (command !== null) return [codeRow('command', command, labels)];

    return valueRows(
      connectUrl === undefined
        ? args
        : { server: connectServer, url: connectUrl },
      labels,
    );
  };

  const format = useFormatter();
  const { at, time } = callTime(artifact, createdAt, format);

  // The library line reads the library list from the shell, so other blocks never mount it.
  const refusal =
    outcome === 'refused' && LIBRARY_TOOLS.has(toolName) ? (
      <LibraryRefusalLine toolName={toolName} args={args} artifact={artifact} />
    ) : null;

  const reason =
    refusal === null
      ? reasonLine(t, tChat, tAgents, {
          outcome,
          artifact,
          server,
          plugin,
          toolName,
          result,
          renderAccountLink: accountLink,
          tokenServer:
            server !== null &&
            connections.some(
              (row) => row.server === server && row.mode === 'token',
            ),
        })
      : null;

  const folderResult =
    isAction && (look.showsResult || outcome === 'tool_error')
      ? folderResultOf(toolName, look.showsResult, result)
      : null;

  const shownResult =
    runCode !== null && (result === undefined || result === '')
      ? NO_RUN_VALUE
      : result;

  const showsResultText =
    view === undefined &&
    look.showsResult &&
    folderResult === null &&
    shownResult !== undefined;

  const resultText = showsResultText ? resultTextOf(shownResult) : null;

  const output =
    runCode !== null && look.showsResult ? textField(artifact, 'output') : null;

  /** A training trial lists the tools it recorded. */
  const recorded =
    RecordedSchema.safeParse(field(artifact, 'recorded')).data ?? null;

  /** What the user answered to the card of a CLI's permission. */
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
      {...root}
      className={cn('w-full', SEARCH_MARK_CLASS)}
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
          ...(changes === undefined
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
        {procedure !== null && (
          <span className="text-muted-foreground shrink-0 text-caption tabular-nums">
            {tChat('tool.procedure.progress', {
              done: procedure.operations.filter(
                (op) => op.status === 'completed',
              ).length,
              total: procedure.operations.length,
            })}
          </span>
        )}
        {detail === null ? null : (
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
        )}
        {changes !== undefined && (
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
      {foldedNote(view, procedure, refusal, reason)}
      <Collapsible.Panel
        data-slot="tool-fallback-content"
        className={cn(
          'overflow-hidden',
          'data-open:animate-collapsible-down data-closed:animate-collapsible-up [--tw-duration:var(--duration-normal)]',
        )}
      >
        <div className={DETAIL_BLOCK_CLASS}>
          <SourceChips sources={sources} />
          {file !== null && <CallFile file={file} size="small" />}
          {procedure !== null && <ProcedureProgress procedure={procedure} />}
          {view?.details ?? (
            <ValueRows
              label={tChat('tool.arguments')}
              rows={runCode?.rows ?? argumentRows()}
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
          {resultText === null ? null : (
            <ValueRows
              label={tChat('tool.result')}
              rows={flatRows(parsedResult(shownResult))}
              raw={resultText}
              disclosure={false}
              density="data"
            />
          )}
          {output !== null && output !== '' ? (
            <ValueRows
              label={tChat('tool.scriptOutput')}
              rows={null}
              raw={output}
              disclosure={false}
              density="data"
            />
          ) : null}
          {recorded === null ? null : (
            <p className="text-muted-foreground flex items-start gap-1.5 text-caption">
              <PencilOffIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {tChat('tool.recordedLine')}{' '}
                <span className="font-mono">{recorded.join(', ')}</span>
              </span>
            </p>
          )}
          {savedRecord !== null && <SavedRecordActions record={savedRecord} />}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
