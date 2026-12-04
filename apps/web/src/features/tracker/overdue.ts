import type { TrackerTaskSummary } from '@overture-os/contracts';

/**
 * The overdue rule (tracker-extras KD-5, AC-06.2): the due day is before `today`, the browser's day `YYYY-MM-DD`,
 * and the task is neither done nor cancelled. Days compare as strings: both are `YYYY-MM-DD`.
 */
export function isOverdue(
  task: Pick<TrackerTaskSummary, 'dueDate' | 'status'>,
  today: string,
): boolean {
  return (
    task.dueDate !== null &&
    task.dueDate < today &&
    task.status !== 'done' &&
    task.status !== 'cancelled'
  );
}
