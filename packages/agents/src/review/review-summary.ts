import type { Logger } from '@overture-os/common';
import { MEMORY_TOOLS, READ_RUN_TOOL } from '@overture-os/contracts';
import type {
  ConversationsRepository,
  RuntimeModelCallsRepository,
} from '@overture-os/db';
import type { TaskControl, TaskEndHookInput } from '@overture-os/runtime';

import type { History } from '../session/history';
import type { HistoryEntry } from '../session/history-entries';
import { agentTaskInputOf } from '../session/sessions';

const [REMEMBER_TOOL, , FORGET_TOOL] = MEMORY_TOOLS;

/** What a review did, counted from the results of its calls. */
interface ReviewCounts {
  /** Distinct runs `read_run` read. */
  readonly runsRead: number;
  readonly created: number;
  readonly changed: number;
  readonly deleted: number;
}

function argOf(args: unknown, key: string): unknown {
  return typeof args === 'object' && args !== null && key in args
    ? (args as Record<string, unknown>)[key]
    : undefined;
}

/**
 * The counts of a review's history (daily-learning NFR-01): the runs read, and the memory records created — a
 * successful `remember` without a version —, changed — with one — and deleted — a successful `forget`.
 */
function reviewCounts(entries: readonly HistoryEntry[]): ReviewCounts {
  const runs = new Set<unknown>();
  let created = 0;
  let changed = 0;
  let deleted = 0;
  for (const entry of entries) {
    if (entry.kind !== 'tool_result') continue;
    const { tool, args, outcome, server } = entry.content;
    if (server !== null || outcome !== 'success') continue;
    if (tool === READ_RUN_TOOL) runs.add(argOf(args, 'run'));
    if (tool === REMEMBER_TOOL) {
      if (argOf(args, 'version') === undefined) created += 1;
      else changed += 1;
    }
    if (tool === FORGET_TOOL) deleted += 1;
  }
  return { runsRead: runs.size, created, changed, deleted };
}

/**
 * The summary of a review at any end of its task (daily-learning DD, C3 «Итог пары»; NFR-01): one log record with
 * the agent, the employee, midnight or the button, the runs given and read, the records created, changed and
 * deleted, the cost of the tree by the token ledger, the duration and the error — ids and numbers only, never a
 * record's or a run's text.
 */
export async function logReviewSummary(
  deps: {
    readonly tasks: Pick<TaskControl, 'get'>;
    readonly history: Pick<History, 'after'>;
    readonly sessionRows: Pick<ConversationsRepository, 'find'>;
    readonly modelCalls: Pick<RuntimeModelCallsRepository, 'sumTree'>;
    readonly logger: Logger;
  },
  end: TaskEndHookInput,
): Promise<void> {
  if (end.ownerId === null)
    throw new Error(`Review ${end.taskId} has no owner`);
  const [task, session, entries, costUsd] = await Promise.all([
    deps.tasks.get(end.taskId, end.ownerId),
    deps.sessionRows.find(end.taskId),
    deps.history.after(end.taskId, 0),
    deps.modelCalls.sumTree(end.rootId),
  ]);
  const review = agentTaskInputOf(task.input).memoryReview;
  deps.logger.info('memory review ended', {
    reviewId: end.taskId,
    agentId: session?.agentId ?? null,
    ownerId: end.ownerId,
    manual: review?.manual ?? null,
    reviewStartedAt: review?.startedAt ?? null,
    status: end.status,
    runsGiven: review?.runs.length ?? 0,
    ...reviewCounts(entries),
    costUsd,
    durationMs: end.finishedAt.getTime() - task.createdAt.getTime(),
    failure: end.failure,
  });
}
