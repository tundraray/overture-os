import type { MyModel } from '@overture-os/contracts';

/** The share of the quota at or below which the remaining amount is shown under the composer (chat-elements AC-08.1). */
const QUOTA_LOW_SHARE = 0.1;

/** The view of the quota line EL-05: little left, or used up; `null` — no limit, or more than a tenth left (AC-08.4). */
export type QuotaWarning = 'low' | 'usedUp';

export function quotaWarningOf(row: MyModel): QuotaWarning | null {
  if (row.quotaUsd === null) return null;
  if (row.exhausted) return 'usedUp';
  return row.remainingUsd !== null &&
    row.remainingUsd <= row.quotaUsd * QUOTA_LOW_SHARE
    ? 'low'
    : null;
}

/** The day a quota resets, `YYYY-MM-DD`: the first of the UTC month after `now`'s, as the API counts spend (AC-08.3). */
export function quotaResetDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}
