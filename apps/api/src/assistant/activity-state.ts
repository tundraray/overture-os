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

/** The status the user sees: an open card in the linked work of an activity in progress makes it wait for the user. */
export function shownStatus(
  { status, links }: Pick<ActivityListRow, 'status' | 'links'>,
  { trees, unfinished }: LinkedWork,
): ActivityStatus {
  if (status !== in_progress) return status;
  const inside = new Set(
    targetsOf(links).flatMap((target) =>
      tasksAt(target, trees).map(({ taskId }) => taskId),
    ),
  );
  const asks = unfinished.some(
    (task) =>
      inside.has(task.taskId) && !isRootAtRest(task) && isQuestion(task),
  );
  return asks ? needs_decision : status;
}
