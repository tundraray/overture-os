import type { ForkPrefix } from '../model/provider-messages';
import { foldCalls, type CallState } from '../session/call-state';
import {
  RequestStartSchema,
  type HistoryEntry,
  type RequestStart,
} from '../session/history-entries';
import type { Session } from '../session/sessions';

import type { BaseAgent } from './base-agent';
import { withoutOldState } from './rules/request-start';

/** The history the model sees: the fork prefix and the own entries. */
export interface SessionHistory {
  /** The parent's part of a fork's history, until the fork's first compaction: a summary covers it too (KD-7). */
  readonly forkPrefix?: ForkPrefix;
  /**
   * The own entries after the last compaction's boundary (its tail, the compaction, what follows), in `seq` order,
   * without the platform messages the start of the request is newer than.
   */
  readonly entries: readonly HistoryEntry[];
  /** `seq` of the last own entry, one left out of `entries` included; 0 for an empty history. */
  readonly lastSeq: number;
}

/**
 * What an agent reads of its session at its start: the session row, the history the model sees and the calls of
 * its entries (`foldCalls`). Bounded by the last compaction; a fork's prefix goes at its first one. A value:
 * nothing edits it.
 */
export interface AgentState extends SessionHistory {
  readonly session: Session;
  /** The stored start of the requests; `null` until the first model call and after a compaction. */
  readonly requestStart: RequestStart | null;
  readonly calls: readonly CallState[];
}

/**
 * The state of the agent as the database holds it: its session, its entries after the last compaction's boundary
 * (`history.visible`), the start of its requests and, for a fork that has not compacted yet, the parent's entries
 * through the fork point. The state the parent's platform messages told is the parent's, so the fork reads none.
 * Every agent task has its session from its creation on (KD-8): one without it is a defect and throws.
 */
export async function loadState(
  agent: Pick<BaseAgent, 'sessions' | 'history' | 'conversationRows'>,
  taskId: string,
): Promise<AgentState> {
  const session = await agent.sessions.get(taskId);
  if (session === undefined) throw new Error(`Agent ${taskId} has no session`);
  const entries = await agent.history.visible(taskId);
  const requestStart = RequestStartSchema.nullable().parse(
    await agent.conversationRows.requestStart(taskId),
  );
  const compacted = entries.some((entry) => entry.kind === 'compaction');
  const forkPrefix: ForkPrefix | undefined =
    compacted || session.parentId === null || session.forkedThroughSeq === null
      ? undefined
      : {
          throughSeq: session.forkedThroughSeq,
          entries: withoutOldState(
            await agent.history.through(
              session.parentId,
              session.forkedThroughSeq,
            ),
            null,
          ),
        };
  return {
    session,
    ...(forkPrefix === undefined ? {} : { forkPrefix }),
    entries: withoutOldState(entries, requestStart),
    requestStart,
    lastSeq: entries.at(-1)?.seq ?? 0,
    calls: foldCalls(entries),
  };
}

/**
 * The owner of an agent's task. Only the platform's own work runs without an owner (data-model design-schema.md
 * KD-4); an agent always runs for a user, so a task without one is a broken invariant, not a case to handle.
 */
export function agentOwner(task: {
  readonly taskId: string;
  readonly ownerId: string | null;
}): string {
  if (task.ownerId === null) {
    throw new Error(`Agent task ${task.taskId} has no owner`);
  }
  return task.ownerId;
}
