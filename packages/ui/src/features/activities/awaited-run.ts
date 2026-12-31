import type { ActivitySummary } from '@overture-os/contracts';

/** The next run an activity in progress waits for, shown in place of its status; `null` — the status is shown. */
export const awaitedRunOf = ({
  status,
  time,
}: Pick<ActivitySummary, 'status' | 'time'>): string | null =>
  status === 'in_progress' ? (time?.nextRunAt ?? null) : null;
