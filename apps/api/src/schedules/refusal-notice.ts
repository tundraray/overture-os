import type { SendRefusal } from '@overture-os/contracts';
import type { ScheduleRunRow } from '@overture-os/db';

/**
 * Whether a trigger tells the schedule's owner about its refusal: only a trigger at its term, only an active owner, and
 * only a reason other than the previous trigger's, so a schedule refused every hour for one reason tells it once.
 */
export function noticesRefusal({
  refusal,
  manual,
  previous,
  ownerActive,
}: {
  refusal: SendRefusal;
  manual: boolean;
  /** The schedule's latest trigger before this one, manual ones included. */
  previous: Pick<ScheduleRunRow, 'refusal'> | undefined;
  ownerActive: boolean;
}): boolean {
  return !manual && ownerActive && refusal !== previous?.refusal;
}
