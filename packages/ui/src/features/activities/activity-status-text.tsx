import { useTranslations } from 'use-intl';

import type { ActivityStatus } from '@overture-os/contracts';

/** The status in words; one that waits for the user stands out by weight. */
export function ActivityStatusText({ status }: { status: ActivityStatus }) {
  const t = useTranslations('shell.panel.activity.status');
  return status === 'needs_decision' ? (
    <span className="font-semibold text-foreground">{t(status)}</span>
  ) : (
    t(status)
  );
}
