'use client';
import { useFormatter, useTranslations } from 'use-intl';
import type { MyModel, MyModels } from '@overture-os/contracts';
import { AgentStatus } from './agent-status';
import {
  formatMonth,
  formatQuota,
  utcMonthOf,
  type Formatter,
} from './formats';
import type { ErrorsTranslator } from './reply-failure';

/**
 * The row whose amounts a quota failure at `at` shows: the event's model, while the answer is for the
 * event's UTC month and the quota is still spent. Otherwise the amounts would not be the ones the agent
 * hit, and the line reads without them.
 */
export function quotaRowOf(
  models: MyModels,
  model: string,
  at: string,
): MyModel | null {
  if (models.month !== utcMonthOf(new Date(at))) return null;
  return (
    models.models.find((row) => row.model === model && row.exhausted) ?? null
  );
}

/** QS-01 (MC-14) without the time, which the event line adds; without a row or a quota — "Failed: quota used up". */
export function quotaFailureText(
  t: ErrorsTranslator,
  format: Formatter,
  row: MyModel | null,
  month: string,
): string {
  if (row === null || row.quotaUsd === null) {
    return t('failedEvent', {
      reason: t('failureReason.quota_exhausted'),
    });
  }
  return t('quota.failure', {
    model: row.name,
    spent: format.number(row.spentUsd, 'usd'),
    quota: formatQuota(format, row.quotaUsd),
    month: formatMonth(format, month),
  });
}

/** MC-17: the polite announcement of a QS-01 line. */
function quotaFailureAnnouncement(
  t: ErrorsTranslator,
  row: MyModel | null,
): string {
  return row === null
    ? t('quota.announcement')
    : t('quota.announcementNamed', { model: row.name });
}

/**
 * QS-01: the quota failure with the spend and the quota of the failed model's month, and the hint under it. Without
 * `row` it reads "Failed: quota used up". The line announces itself politely where it stands (MC-17), once `settled`:
 * the read of the amounts has ended.
 */
export function QuotaFailureLine({
  at,
  row,
  month,
  settled,
}: {
  at: string;
  row: MyModel | null;
  month: string;
  settled: boolean;
}) {
  const format = useFormatter();
  const t = useTranslations('errors');
  return (
    <div data-slot="quota-failure" className="flex min-w-0 flex-col">
      <AgentStatus
        variant="event"
        status="failed"
        text={quotaFailureText(t, format, row, month)}
        at={at}
      />
      <p className="text-muted-foreground pl-5 text-caption font-medium">
        {t('quota.hint')}
      </p>
      <span aria-live="polite" className="sr-only">
        {settled ? quotaFailureAnnouncement(t, row) : ''}
      </span>
    </div>
  );
}
