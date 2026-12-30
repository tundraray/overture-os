import { useFormatter, useTranslations } from 'use-intl';

import type { ActivitySummary } from '@overture-os/contracts';

import { formatListTime } from '../../formats';

/** The status in words, with the next run of a scheduled activity; one that waits for the user stands out by weight. */
export function ActivityStatusText({
  activity: { status, scheduledAt },
}: {
  activity: Pick<ActivitySummary, 'status' | 'scheduledAt'>;
}) {
  const t = useTranslations('shell.panel.activity');
  const format = useFormatter();
  if (scheduledAt !== null)
    return t('scheduled', { time: formatListTime(format, scheduledAt) });
  return status === 'needs_decision' ? (
    <span className="font-semibold text-foreground">
      {t(`status.${status}`)}
    </span>
  ) : (
    t(`status.${status}`)
  );
}
