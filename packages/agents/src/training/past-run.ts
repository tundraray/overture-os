import { MEMORY_TOOLS } from '@overture-os/contracts';
import type {
  ConversationsRepository,
  DocumentsRepository,
  SettingsRepository,
} from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';

import { reportOf } from '../agent/step/deliver';
import { taskQuestion } from '../start/brief';
import { foldCalls } from '../session/call-state';
import type { History } from '../session/history';
import { descendantsOf } from '../session/task-tree';
import {
  maskValue,
  readToolResultSettings,
  wrapperText,
} from '../tools/results/large-result';
import type { ToolRunResult } from '../tools/tool';
import { reAsksOf } from './training-reads';

/** The most characters of a task's first phrase in a list of past runs. */
const FIRST_PHRASE_MAX = 200;

/** What the read of a past run works with. */
export interface PastRunDeps {
  readonly conversationRows: Pick<ConversationsRepository, 'find' | 'findMany'>;
  readonly documentRows: Pick<DocumentsRepository, 'listNotepad'>;
  readonly history: Pick<History, 'after' | 'taskText'>;
  readonly tasks: Pick<TaskControl, 'get' | 'listTree'>;
}

/** The first phrase of a task text, on one line and cut. */
export function firstPhrase(text: string): string {
  const [first = ''] = taskQuestion(text)
    .trim()
    .split(/(?<=[.!?])\s|\n/u);
  return first.slice(0, FIRST_PHRASE_MAX);
}

/**
 * A memory call not of the agent's scope — the user's, or a missing or invalid one: its record's description
 * and text never reach the reader (design-training.md KD-2; daily-learning KD-7).
 */
function hidesRecord(call: {
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
}): boolean {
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

/** A past run's conversation row and task, read by its own owner. */
export async function pastRun(
  deps: Pick<PastRunDeps, 'conversationRows' | 'tasks'>,
  conversation: string,
) {
  const row = await deps.conversationRows.find(conversation);
  if (row === undefined)
    throw new Error(`Past task ${conversation} has no conversation`);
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
 * The tool calls of one run with their outcomes; a memory call of the user's scope without its record, and one
 * refused by the check without the rejected description and text (its refusal text is fixed and echoes neither).
 */
async function callsOf(history: PastRunDeps['history'], runId: string) {
  const entries = await history.after(runId, 0);
  const origins = new Map(
    foldCalls(entries).map(({ callId, origin }) => [callId, origin]),
  );
  return entries.flatMap((entry) => {
    if (entry.kind !== 'tool_result') return [];
    const { callId, tool, server, args, outcome, refusalReason, text } =
      entry.content;
    const origin = origins.get(callId);
    const hidden = hidesRecord({ tool, server, args });
    const rejected =
      refusalReason === 'looks_like_secret' ||
      refusalReason === 'looks_like_instruction';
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
        args: hidden ? { scope: 'user' } : rejected ? { scope: 'agent' } : args,
        outcome,
        refusalReason,
        text: hidden ? null : text,
      },
    ];
  });
}

/** A run and the runs under it, each with its name and its tool calls. */
export async function runsOf(
  deps: Pick<PastRunDeps, 'conversationRows' | 'history' | 'tasks'>,
  runId: string,
  rootId: string,
  ownerId: string,
) {
  const tree = await deps.tasks.listTree(rootId, ownerId);
  const runIds = [
    runId,
    ...descendantsOf(tree, runId).map((task) => task.taskId),
  ];
  const runRows = await deps.conversationRows.findMany(runIds);
  return Promise.all(
    runIds.map(async (id) => ({
      conversation: id,
      name: runRows.find((run) => run.id === id)?.name ?? null,
      calls: await callsOf(deps.history, id),
    })),
  );
}

/**
 * One past run as the trainer's `read_past_task` and the nightly review's `read_run` read it (design-training.md
 * KD-2; daily-learning KD-7): the task, how it ended, the short answer or the error, the tool calls of the run and
 * its subagents with their outcomes, the user's messages after its report and the documents of its notepad.
 * The caller checked that the run is one it may read.
 */
export async function readPastRun(deps: PastRunDeps, conversation: string) {
  const { row, task } = await pastRun(deps, conversation);
  return {
    conversation,
    task: await deps.history.taskText(conversation),
    status: task.status,
    answer: answerOf(task),
    runs: await runsOf(deps, conversation, task.rootId, row.ownerId),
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
  const settings = await readToolResultSettings(deps.settingsRows);
  return {
    kind: 'done',
    outcome: 'success',
    text:
      text.length <= settings.storeFromChars
        ? text
        : wrapperText({ callId, text, previewChars: settings.previewChars }),
    stored: { value: masked, text },
  };
}
