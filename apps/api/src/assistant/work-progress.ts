import { isQuestion } from '@overture-os/agents';
import { subAgentPath, TaskStatusSchema } from '@overture-os/contracts';
import type { TreeTaskRow, UnfinishedTaskRow } from '@overture-os/db';

import type { WorkRecords } from './work-records';
import { subtrees, type WorkScope } from './work-scope';
import {
  cardOf,
  isInterrupted,
  isRootAtRest,
  workerName,
  type WorkCard,
  type WorkPlace,
} from './work-state';

/** What holds a part of the work up, and since when. */
export type WorkBlock = { readonly name: string; readonly at: Date } & (
  | { readonly kind: 'card'; readonly card: WorkCard }
  | { readonly kind: 'interrupted' | 'waits_for_place' }
  | { readonly kind: 'failed'; readonly reason: string | null }
);

export interface WorkProgress {
  /** The directions that are being worked on. */
  readonly working: readonly WorkPlace[];
  readonly blocks: readonly WorkBlock[];
}

export const directionPlace = ({
  taskId,
  rootId,
  description,
}: TreeTaskRow): WorkPlace => ({
  name: description ?? '',
  path: subAgentPath(rootId, taskId),
});

const { completed, failed, stopped, waiting } = TaskStatusSchema.enum;
const ENDED: readonly string[] = [completed, failed, stopped];

/** What goes on in the directions of an item and what waits or failed inside it. */
export function progressOf(
  scope: WorkScope,
  directions: readonly TreeTaskRow[],
  {
    unfinished,
    waitingForSlot,
  }: Pick<WorkRecords, 'unfinished' | 'waitingForSlot'>,
): WorkProgress {
  const inside = new Set(scope.tasks.map(({ taskId }) => taskId));

  const blocks = unfinished
    .filter((task) => inside.has(task.taskId) && !isRootAtRest(task))
    .flatMap((task): WorkBlock[] => {
      if (isQuestion(task)) {
        const { card, description } = cardOf(task);
        return [{ kind: 'card', card, name: description, at: task.createdAt }];
      }

      const name = workerName(task);
      if (isInterrupted(task)) {
        return [{ kind: 'interrupted', name, at: task.updatedAt }];
      }

      return waitingForSlot.has(task.taskId)
        ? [{ kind: 'waits_for_place', name, at: task.createdAt }]
        : [];
    });

  const isHeld = (task: UnfinishedTaskRow): boolean =>
    isQuestion(task) || isInterrupted(task) || waitingForSlot.has(task.taskId);

  // Somebody under the direction works, or nobody under it waits for the user or a place.
  const isWorkedOn = ({ taskId }: TreeTaskRow): boolean => {
    const ids = new Set(
      subtrees(scope.tasks, [taskId]).map((task) => task.taskId),
    );

    const under = unfinished.filter((task) => ids.has(task.taskId));
    return (
      under.some((task) => !isHeld(task) && task.status !== waiting) ||
      !under.some(isHeld)
    );
  };

  return {
    working: directions
      .filter((task) => !ENDED.includes(task.status) && isWorkedOn(task))
      .map(directionPlace),
    blocks: [
      ...blocks,
      ...directions.flatMap((task): WorkBlock[] =>
        task.status === failed && task.finishedAt !== null
          ? [
              {
                kind: 'failed',
                name: task.description ?? '',
                reason: task.failureReason,
                at: task.finishedAt,
              },
            ]
          : [],
      ),
    ],
  };
}
