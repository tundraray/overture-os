import type { SendRefusal } from '@overture-os/contracts';
import type { TrackerTaskRunRow } from '@overture-os/db';

/**
 * Whether a run at its time tells the task's owner about its refusal: only an active owner, and only a reason other than
 * the previous run's, so a task refused every hour for one reason tells it once.
 */
export function noticesRefusal({
  refusal,
  previous,
  ownerActive,
}: {
  refusal: SendRefusal;
  /** The task's last run before this one. */
  previous: Pick<TrackerTaskRunRow, 'refusal'> | undefined;
  ownerActive: boolean;
}): boolean {
  return ownerActive && refusal !== previous?.refusal;
}
