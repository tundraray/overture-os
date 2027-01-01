import type { RunNumbers } from '@overture-os/contracts';
import type {
  MessagesRepository,
  ModelCallRow,
  RunEntryCount,
  RuntimeModelCallsRepository,
} from '@overture-os/db';
import { isFinished, type Task } from '@overture-os/runtime';

import { descendantsOf, scriptTasksOf } from '../../../session';
import { scriptEndingOf } from '../../../tools';
import { runTasks } from '../mark';

/**
 * A run's numbers but its re-asks, which the caller adds — the user's messages after a past task's report, none for a
 * run of a check — and its spend by model, by the run's agent and each subagent, and by each model call.
 */
export type RunProfile = Omit<RunNumbers, 'reAsks'> & {
  readonly models: readonly {
    readonly model: string;
    readonly calls: number;
    readonly costUsd: number;
  }[];
  readonly agents: readonly {
    readonly taskId: string;
    readonly costUsd: number;
  }[];
  readonly calls: readonly ModelCallRow[];
};

type ErrorKind = keyof RunNumbers['errors'];

const LIMIT_REASONS: readonly (string | null)[] = [
  'run_limit',
  'code_run_limit',
  'depth_limit',
];

/** The count of errors by kind before any is counted. */
export const noErrors = (): RunNumbers['errors'] => ({
  invalidArguments: 0,
  refusals: 0,
  connection: 0,
  limits: 0,
  procedures: 0,
});

/** The kind of error an ended call counts as; `null` — not an error. */
function errorKind(entry: RunEntryCount): ErrorKind | null {
  switch (entry.outcome) {
    case 'refused':
      if (entry.refusalReason === 'invalid_arguments') {
        return 'invalidArguments';
      }

      return LIMIT_REASONS.includes(entry.refusalReason)
        ? 'limits'
        : 'refusals';
    case 'rejected':
      return 'refusals';
    case 'transport_failure':
    case 'auth_required':
      return 'connection';
    case 'tool_error':
      return entry.mcp ? 'connection' : 'procedures';
    default:
      return null;
  }
}

const sumOf = <T>(items: readonly T[], value: (item: T) => number): number =>
  items.reduce((total, item) => total + value(item), 0);

/**
 * The profile of the run `runId` from what its caller read: the task tree, the model calls of the run's tasks and the
 * counted entries of their conversations (`runEntryCounts`). Each call belongs to one task, so it counts once.
 */
function runProfile(
  tree: readonly Task[],
  runId: string,
  calls: readonly ModelCallRow[],
  entries: readonly RunEntryCount[],
): RunProfile {
  const run = tree.find((task) => task.taskId === runId);
  if (run === undefined) throw new Error(`Run ${runId} is not in its tree`);

  const below = descendantsOf(tree, runId);
  const members = [run, ...below];
  const errors = noErrors();

  for (const entry of entries) {
    const kind = errorKind(entry);
    if (kind !== null) errors[kind] += entry.count;
  }

  // The call of a script that went to the background ended well; the script's own failure is in its task.
  errors.procedures += members
    .flatMap((task) => scriptTasksOf(tree, task.taskId))
    .filter(
      (script) =>
        isFinished(script.status) &&
        scriptEndingOf(script).outcome === 'tool_error',
    ).length;

  const models = [...new Set(calls.map((call) => call.model))].map((model) => {
    const ofModel = calls.filter((call) => call.model === model);
    return {
      model,
      calls: ofModel.length,
      costUsd: sumOf(ofModel, (call) => call.costUsd),
    };
  });

  return {
    ending: run.status,
    // A stop that began before the run was created ends it with the earlier time of its own transaction.
    durationMs: Math.max(
      0,
      (run.finishedAt ?? run.updatedAt).getTime() - run.createdAt.getTime(),
    ),
    steps: sumOf(members, (task) => task.stepNo),
    modelCalls: calls.length,
    toolCalls: sumOf(entries, (entry) => entry.count),
    toolResultChars: sumOf(entries, (entry) => entry.chars),
    subagents: below.length,
    depth: Math.max(...members.map((task) => task.depth)) - run.depth,
    inputTokens: sumOf(calls, (call) => call.inputTokens),
    outputTokens: sumOf(calls, (call) => call.outputTokens),
    cacheReadTokens: sumOf(calls, (call) => call.cacheReadTokens),
    cacheWriteTokens: sumOf(calls, (call) => call.cacheWriteTokens),
    costUsd: sumOf(calls, (call) => call.costUsd),
    errors,
    models,
    agents: members.map((task) => ({
      taskId: task.taskId,
      costUsd: sumOf(
        calls.filter((call) => call.taskId === task.taskId),
        (call) => call.costUsd,
      ),
    })),
    calls,
  };
}

/** Reads the model calls and the counted entries of the run's tasks and profiles the run: two reads over the tree. */
export async function readRunProfile(
  rows: {
    readonly messages: Pick<MessagesRepository, 'runEntryCounts'>;
    readonly modelCalls: Pick<RuntimeModelCallsRepository, 'listTasks'>;
  },
  tree: readonly Task[],
  runId: string,
): Promise<RunProfile> {
  const taskIds = runTasks(tree, runId);

  const [calls, entries] = await Promise.all([
    rows.modelCalls.listTasks(taskIds),
    rows.messages.runEntryCounts(taskIds),
  ]);

  return runProfile(tree, runId, calls, entries);
}
