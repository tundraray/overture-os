import {
  TrackerTaskStatusSchema,
  type TrackerTaskStatus,
} from '@overture-os/contracts';

/** A card's status the board shows until the list's next answer (tracker-extras KD-3). */
export type PendingMove = { taskId: string; status: TrackerTaskStatus };

export type BoardColumn<T> = { status: TrackerTaskStatus; tasks: T[] };

/**
 * The list's answer as the board's six columns in the status order (tracker-board.md): every task in the column of
 * its status — of the pending one for the moved card — in the answer's order, which is the server's sort.
 */
export function boardColumns<
  T extends { id: string; status: TrackerTaskStatus },
>(tasks: readonly T[], pending: PendingMove | null): BoardColumn<T>[] {
  const statusOf = (task: T): TrackerTaskStatus =>
    task.id === pending?.taskId ? pending.status : task.status;
  return TrackerTaskStatusSchema.options.map((status) => ({
    status,
    tasks: tasks.filter((task) => statusOf(task) === status),
  }));
}

/**
 * The status a card released over a column takes (KD-3): the column's own, or `null` — released over the column the
 * card stands in or outside the columns, which changes nothing. `over` is the column's mark, absent outside them.
 */
export function dropStatus(
  from: TrackerTaskStatus,
  over: string | null,
): TrackerTaskStatus | null {
  const parsed = TrackerTaskStatusSchema.safeParse(over);
  return parsed.success && parsed.data !== from ? parsed.data : null;
}
