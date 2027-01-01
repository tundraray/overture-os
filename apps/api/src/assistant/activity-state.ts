import { isQuestion } from '@overture-os/agents';
import {
  ActivityStatusSchema,
  parsePath,
  type ActivityStatus,
  type PathTarget,
} from '@overture-os/contracts';
import type {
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
  /** The linked tasks of the user that wait for him. */
  readonly waitingTaskIds: ReadonlySet<string>;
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

/** Whether the assistant still works on an activity of this status. */
export const isOpen = (status: ActivityStatus): boolean =>
  status === in_progress || status === needs_decision;

/** The status the user sees: an open card or a waiting task in the linked work of an activity in progress makes it wait for the user. */
export function shownStatus(
  { status, links }: Pick<ActivityListRow, 'status' | 'links'>,
  { trees, unfinished, waitingTaskIds }: LinkedWork,
): ActivityStatus {
  if (status !== in_progress) return status;

  const targets = targetsOf(links);

  const inside = new Set(
    targets.flatMap((target) =>
      tasksAt(target, trees).map(({ taskId }) => taskId),
    ),
  );

  const asks =
    targets.some(
      (target) => target.kind === 'task' && waitingTaskIds.has(target.id),
    ) ||
    unfinished.some(
      (task) =>
        inside.has(task.taskId) && !isRootAtRest(task) && isQuestion(task),
    );

  return asks ? needs_decision : status;
}
