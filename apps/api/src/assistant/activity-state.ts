import { isQuestion } from '@overture-os/agents';
import {
  ActivityStatusSchema,
  parsePath,
  type ActivitySummary,
  type PathTarget,
} from '@overture-os/contracts';
import type {
  ActiveScheduleRow,
  ActivityListRow,
  TreeTaskRow,
  UnfinishedTaskRow,
} from '@overture-os/db';

import { assignmentScope } from './work-scope';
import { isRootAtRest } from './work-state';

/** What the work linked with the activities of one user is doing. */
export interface LinkedWork {
  /** The trees of the linked conversations and agents. */
  readonly trees: readonly TreeTaskRow[];
  /** The unfinished tasks of those trees. */
  readonly unfinished: readonly UnfinishedTaskRow[];
  /** The user's active schedules, the nearest term first. */
  readonly schedules: readonly ActiveScheduleRow[];
}

export const targetsOf = (links: readonly string[]): PathTarget[] =>
  links.flatMap((link) => parsePath(link) ?? []);

/** The tasks that work for a link: a whole conversation, or the latest run of an agent with everything under it. */
function tasksAt(
  target: PathTarget,
  trees: readonly TreeTaskRow[],
): readonly TreeTaskRow[] {
  if (target.kind !== 'chat' && target.kind !== 'agent') return [];
  const tree = trees.filter(({ rootId }) => rootId === target.rootId);
  return target.kind === 'chat'
    ? tree
    : (assignmentScope(tree, target.agentId)?.tasks ?? []);
}

const { in_progress, needs_decision } = ActivityStatusSchema.enum;

/**
 * The status the user sees: only an activity in progress is refined by its linked work. An open card there makes it
 * wait for the user; with nobody at work it is scheduled for the next run of a linked schedule.
 */
export function shownState(
  { status, links }: Pick<ActivityListRow, 'status' | 'links'>,
  { trees, unfinished, schedules }: LinkedWork,
): Pick<ActivitySummary, 'status' | 'scheduledAt'> {
  if (status !== in_progress) return { status, scheduledAt: null };
  const targets = targetsOf(links);
  const inside = new Set(
    targets.flatMap((target) =>
      tasksAt(target, trees).map(({ taskId }) => taskId),
    ),
  );
  const active = unfinished.filter(
    (task) => inside.has(task.taskId) && !isRootAtRest(task),
  );
  if (active.some(isQuestion))
    return { status: needs_decision, scheduledAt: null };
  const next = schedules.find(({ id }) =>
    targets.some((target) => target.kind === 'schedule' && target.id === id),
  );
  return {
    status,
    scheduledAt:
      active.length > 0 ? null : (next?.nextRunAt?.toISOString() ?? null),
  };
}
