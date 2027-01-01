import { MEMORY_TOOLS, SEARCH_MEMORY_TOOL } from '@overture-os/contracts';
import type {
  ConversationsRepository,
  DocumentsRepository,
  SettingsRepository,
} from '@overture-os/db';
import type { Task, TaskControl } from '@overture-os/runtime';

import { foldCalls, reportOf, type History } from '../../../session';
import { maskValue } from '../../../shared';
import { taskQuestion } from '../../../start';
import {
  fullChars,
  readToolResultSettings,
  resultForModel,
  type ToolRunResult,
} from '../../../tools';
import { runTasks } from '../mark';
import { reAsksOf } from '../training-reads';

import type { ProfiledCall } from './behaviour-profile';

/** The most characters of a task's first phrase in a list of past runs. */
const FIRST_PHRASE_MAX = 200;

/** What the read of a past run works with. */
export interface PastRunDeps {
  readonly conversationRows: Pick<ConversationsRepository, 'find' | 'findMany'>;
  readonly documentRows: Pick<DocumentsRepository, 'listNotepad'>;
  readonly history: Pick<History, 'all' | 'taskText'>;
  readonly tasks: Pick<TaskControl, 'get' | 'listTree'>;
}

/** The first phrase of a task text, on one line and cut. */
export function firstPhrase(text: string): string {
  const [first = ''] = taskQuestion(text)
    .trim()
    .split(/(?<=[.!?])\s|\n/u);

  return first.slice(0, FIRST_PHRASE_MAX);
}

/** A memory search: its question and the lines it found never reach the reader, whatever its arguments. */
function isMemorySearch(call: {
  readonly tool: string;
  readonly server: string | null;
}): boolean {
  return call.server === null && call.tool === SEARCH_MEMORY_TOOL;
}

/**
 * A memory call whose record never reaches the reader: a search, or a call not of the agent's scope — the user's,
 * or a missing or invalid one.
 */
function hidesRecord(call: {
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
}): boolean {
  if (isMemorySearch(call)) return true;

  const { args } = call;
  return (
    call.server === null &&
    MEMORY_TOOLS.some((tool) => tool === call.tool) &&
    !(
      typeof args === 'object' &&
      args !== null &&
      'scope' in args &&
      args.scope === 'agent'
    )
  );
}

/** What the reader gets in place of a hidden call's arguments: nothing of a search, the user's scope otherwise. */
function hiddenArgs(call: {
  readonly tool: string;
  readonly server: string | null;
}): Record<string, unknown> {
  return isMemorySearch(call) ? {} : { scope: 'user' };
}

/** A call the check refused for a secret or an instruction in it: its arguments never reach the reader. */
function rejectedByCheck(refusalReason: string | null): boolean {
  return (
    refusalReason === 'looks_like_secret' ||
    refusalReason === 'looks_like_instruction'
  );
}

/** A past run's conversation row and task, read by its own owner. */
export async function pastRun(
  deps: Pick<PastRunDeps, 'conversationRows' | 'tasks'>,
  conversation: string,
) {
  const row = await deps.conversationRows.find(conversation);
  if (row === undefined) {
    throw new Error(`Past task ${conversation} has no conversation`);
  }

  const task = await deps.tasks.get(conversation, row.ownerId);
  return { row, task };
}

/** The short answer of a finished run, or its error; `null` when it has neither. */
export function answerOf(task: {
  readonly status: string;
  readonly result: unknown;
  readonly failure: { readonly message: string } | null;
}): string | null {
  return task.status === 'completed'
    ? reportOf(task.result)
    : (task.failure?.message ?? null);
}

/**
 * What a finished run answered: its report document — the newest marked report since its start — or else its short
 * answer or its error; `null` when it has none.
 */
export async function runAnswer(
  deps: {
    readonly documentRows: Pick<
      DocumentsRepository,
      'latestReport' | 'findInNotepad'
    >;
  },
  run: Task,
): Promise<string | null> {
  const report = await deps.documentRows.latestReport(run.taskId);

  const document =
    report === undefined
      ? undefined
      : await deps.documentRows.findInNotepad({ runId: run.taskId }, report.id);

  return document?.text ?? answerOf(run);
}

/** The arguments of a call that is not hidden: a rejected one keeps only its scope. */
function uncheckedArgs<T>(args: T, rejected: boolean) {
  return rejected ? { scope: 'agent' } : args;
}

/**
 * The tool calls of one run with their outcomes and the reports of its subagents; a memory search and a memory call of the user's scope without
 * what they read, and one
 * refused by the check without the rejected description and text (its refusal text is fixed and echoes neither).
 */
async function workOf(history: PastRunDeps['history'], runId: string) {
  const entries = await history.all(runId);

  const origins = new Map(
    foldCalls(entries).map(({ callId, origin }) => [callId, origin]),
  );

  const reports = entries.flatMap((entry) => {
    if (entry.kind !== 'child_report') return [];

    const { agentId, callId, description, status, reason, text } =
      entry.content;

    return [{ agentId, callId, description, status, reason, text }];
  });

  const calls = entries.flatMap((entry) => {
    if (entry.kind !== 'tool_result') return [];

    const { callId, tool, server, args, outcome, refusalReason, text } =
      entry.content;

    const origin = origins.get(callId);
    const hidden = hidesRecord({ tool, server, args });
    const rejected = rejectedByCheck(refusalReason);
    return [
      {
        callId,
        ...(origin?.kind === 'procedure' ? { origin } : {}),
        ...(entry.content.childTaskId === undefined
          ? {}
          : { childTaskId: entry.content.childTaskId }),
        ...(entry.content.procedureValue?.kind === 'invalid'
          ? { contractError: entry.content.procedureValue.reason }
          : {}),
        tool,
        server,
        args: hidden
          ? hiddenArgs({ tool, server })
          : uncheckedArgs(args, rejected),
        outcome,
        refusalReason,
        text: hidden ? null : text,
      },
    ];
  });

  return { calls, reports };
}

/** A past run with the task tree it is in, read by the run's own owner. */
export interface PastRunTree {
  readonly conversation: string;
  readonly row: Awaited<ReturnType<typeof pastRun>>['row'];
  readonly task: Awaited<ReturnType<typeof pastRun>>['task'];
  readonly tree: readonly Task[];
}

/** Reads a past run and its task tree. */
export async function pastRunTree(
  deps: Pick<PastRunDeps, 'conversationRows' | 'tasks'>,
  conversation: string,
): Promise<PastRunTree> {
  const { row, task } = await pastRun(deps, conversation);
  const tree = await deps.tasks.listTree(task.rootId, row.ownerId);
  return { conversation, row, task, tree };
}

/** A run and the runs under it in their task tree, each with its name, its tool calls and its subagents' reports. */
export async function runsIn(
  deps: Pick<PastRunDeps, 'conversationRows' | 'history'>,
  tree: readonly Task[],
  runId: string,
) {
  const runIds = runTasks(tree, runId);
  const runRows = await deps.conversationRows.findMany(runIds);
  return Promise.all(
    runIds.map(async (id) => ({
      conversation: id,
      name: runRows.find((run) => run.id === id)?.name ?? null,
      ...(await workOf(deps.history, id)),
    })),
  );
}

/**
 * One past run as the trainer's `read_past_task` and the nightly review's `read_run` read it: the task, how it ended,
 * the short answer or the error, the tool calls of the run and
 * its subagents with their outcomes, the subagents' reports, the user's messages after its report and the documents of its notepad.
 * The caller checked that the run is one it may read.
 */
export async function readPastRun(deps: PastRunDeps, past: PastRunTree) {
  const { conversation, row, task, tree } = past;
  return {
    conversation,
    task: await deps.history.taskText(conversation),
    status: task.status,
    answer: answerOf(task),
    runs: await runsIn(deps, tree, conversation),
    reAsks:
      row.parentId === null
        ? []
        : await reAsksOf(deps.history, row.parentId, conversation),
    documents: (
      await deps.documentRows.listNotepad({ runId: conversation })
    ).map((document) => ({
      id: document.id,
      title: document.title,
      description: document.description,
      report: document.report,
      chars: document.chars,
    })),
  };
}

/**
 * The ended tool calls of a run and the runs under it as the behaviour profile counts them: name, arguments and the
 * length of the full result. A call whose arguments the reader never sees is left out.
 */
export async function profiledCalls(
  history: PastRunDeps['history'],
  past: Pick<PastRunTree, 'conversation' | 'tree'>,
): Promise<ProfiledCall[]> {
  const folded = await Promise.all(
    runTasks(past.tree, past.conversation).map(async (taskId) =>
      foldCalls(await history.all(taskId)).map((call) => ({ ...call, taskId })),
    ),
  );

  return folded
    .flat()
    .flatMap(({ taskId, callId, tool, server, args, result }) =>
      result === null ||
      hidesRecord({ tool, server, args }) ||
      rejectedByCheck(result.refusalReason)
        ? []
        : [
            {
              conversation: past.conversation,
              taskId,
              callId,
              tool,
              server,
              args,
              chars: fullChars(result.text ?? ''),
            },
          ],
    );
}

/** A read's answer: the value masked and stored whole, the model's text a wrapper past the stored threshold. */
export async function storedAnswer(
  deps: {
    readonly settingsRows: Pick<SettingsRepository, 'read'>;
    readonly maskSecrets: (text: string) => string;
  },
  callId: string,
  value: unknown,
): Promise<ToolRunResult> {
  const masked = maskValue(value, deps.maskSecrets);
  const text = JSON.stringify(masked, null, 1);
  const stored = { value: masked, text };
  const settings = await readToolResultSettings(deps.settingsRows);
  return {
    kind: 'done',
    outcome: 'success',
    text: resultForModel(callId, stored, settings).text,
    stored,
  };
}
