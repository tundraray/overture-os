'use client';

import { useFormatter, useTranslations } from 'use-intl';

import type { TrackerTaskSummary } from '@overture-os/contracts';

import { formatComingTime } from '../../formats';
import { useNow } from '../../use-now';

/** A task's next run as words, “tomorrow at 09:00”; `null` — its state is shown instead. */
export function useNextRunText(): (
  task: Pick<TrackerTaskSummary, 'state' | 'nextRunAt'>,
) => string | null {
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const now = useNow();
  return ({ state, nextRunAt }) =>
    state === 'scheduled' && nextRunAt !== null
      ? formatComingTime(format, tFormats, nextRunAt, now)
      : null;
}
