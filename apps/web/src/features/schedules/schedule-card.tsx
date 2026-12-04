'use client';

import { useState } from 'react';
import { ClockIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ScheduleToolAction, ScheduleView } from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  accessDroppedOf,
  type ScheduleCardPartData,
} from '@/features/chat/feed/to-feed';
import { TabState } from '@/features/shell/workspace/tab-state';
import { useResource } from '@/hooks/use-resource';
import { isNotFound } from '@/lib/admin-errors';
import { schedulePath } from '@/lib/shell-route';
import { schedulesApi } from '@/features/schedules/schedules-api';
import { ScheduleForm } from './schedule-dialog';
import { ruleLine, zoneLine } from './schedule-parts';

/** The result word that starts the line (MC-1); a create and a change have none. */
const RESULT_WORD: Partial<Record<ScheduleToolAction, 'paused' | 'resumed'>> = {
  pause: 'paused',
  resume: 'resumed',
};

/**
 * CS-01, CS-02 (schedule-card.md; compact-card.md, «Расписание»): the card of a successful `manage_schedule` call. It
 * shows the schedule as it is now, read on show; from the call it takes only the result word and "Full access
 * removed". A 404 reads as "Schedule deleted", and «Открыть» still opens the tab, which says the schedule is gone.
 */
export function ScheduleCard({
  data,
  onOpen,
}: {
  data: ScheduleCardPartData;
  onOpen: OpenCard;
}) {
  const { scheduleId, name, action, accessDropped } = data;
  const t = useTranslations('schedules');
  const format = useFormatter();
  const deletedByCall = action === 'delete';
  const read = useResource(
    // The delete card reads nothing: the schedule is gone (CS-02).
    () =>
      deletedByCall ? Promise.resolve(null) : schedulesApi.get(scheduleId),
    scheduleId,
    'schedules',
  );
  const schedule = read.data ?? null;
  // A 404 is the same state as a deleted schedule, not a failed read.
  const deleted =
    deletedByCall ||
    read.data === null ||
    (read.status === 'error' && isNotFound(read.error));
  const shownName = deleted || schedule === null ? name : schedule.name;
  const word = RESULT_WORD[action];
  const line = deleted
    ? t('card.deleted')
    : schedule === null
      ? null
      : [
          ...(accessDropped ? [t('card.accessDropped')] : []),
          ...(word === undefined ? [] : [t(`card.${word}`)]),
          ruleLine(t, format, schedule.rule),
          zoneLine(t, schedule.timeZone),
          t(`dialog.access.${schedule.access}`),
        ].join(' · ');
  return (
    <CompactCard
      Icon={ClockIcon}
      name={shownName}
      line={line}
      state={deleted ? 'gone' : 'default'}
      onOpen={onOpen}
      openLabel={t('card.openLabel', { name: shownName })}
    />
  );
}

/**
 * FW-06: the schedule form in the schedule's tab. "Save" keeps the tab open with the saved values, "Cancel" closes
 * the tab; MC-11 stands above the fields while the conversation's last call on it took full access away. A deleted
 * schedule is FW-03 «no longer exists».
 */
export function ScheduleTab({
  scheduleId,
  onClose,
}: {
  scheduleId: string;
  onClose: () => void;
}) {
  const t = useTranslations('schedules');
  const read = useResource(
    () => schedulesApi.get(scheduleId),
    scheduleId,
    'schedules',
  );
  const [saved, setSaved] = useState<{
    schedule: ScheduleView;
    count: number;
  } | null>(null);
  const accessDropped = useFeedSelector(
    (state) => accessDroppedOf(state.view, scheduleId),
    false,
  );
  return (
    <TabState resource={read} gone="schedule" onClose={onClose}>
      {(fetched) => {
        const schedule = saved?.schedule ?? fetched;
        return (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <h2 className="min-w-0 truncate text-base font-semibold">
                {schedule.name}
              </h2>
              <ShellLink
                href={schedulePath(schedule.id)}
                className="text-muted-foreground hover:text-foreground shrink-0 text-sm underline underline-offset-2"
              >
                {t('tab.details')}
              </ShellLink>
            </div>
            {accessDropped && schedule.access === 'read' && (
              <p className="text-foreground text-sm leading-5">
                {t('tab.accessDropped')}
              </p>
            )}
            <ScheduleForm
              // The saved values start the form again, the consent unticked (chat-scheduling KD-3).
              key={saved?.count ?? 0}
              mode={{ kind: 'edit', schedule }}
              onSaved={(next) =>
                setSaved((current) => ({
                  schedule: next,
                  count: (current?.count ?? 0) + 1,
                }))
              }
              onCancel={onClose}
            />
          </div>
        );
      }}
    </TabState>
  );
}
