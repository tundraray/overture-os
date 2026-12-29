'use client';

import { useEffect, useState } from 'react';
import { ClockIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { schedulePath, type ScheduleToolAction } from '@overture-os/contracts';
import {
  schedulesApi,
  lastScheduleCallOf,
  type ScheduleCardData,
} from '@overture-os/client';
import { useReadErrors } from '../../read-errors';
import { TabState, TabReloadError } from '../../tab-state';
import { isNotFound } from '../../admin-errors';
import { useResource } from '../../use-resource';
import { ScheduleForm } from './schedule-dialog';
import { ruleLine, zoneLine } from './schedule-parts';
import { ShellLink } from '../../shell-link';
import { CompactCard, type OpenCard } from '../chat/cards/compact-card';
import { useFeed, useFeedSelector } from '../chat/feed/feed-context';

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
  data: ScheduleCardData;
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
    useReadErrors(),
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
 * Reads the schedule again once the conversation's agent has changed it, not when the feed loads for the first time or
 * older entries join it.
 */
function useReloadOnScheduleCall(scheduleId: string, reload: () => void): void {
  const feed = useFeed();
  useEffect(() => {
    if (feed === null) return;
    let seen = feed.getState().lastSeq;
    return feed.subscribe(({ view, lastSeq }, previous) => {
      if (view === previous.view) return;
      // The first load brings the calls made before the tab opened.
      if (previous.view === null) {
        seen = lastSeq;
        return;
      }
      const call = lastScheduleCallOf(view, scheduleId);
      if (call === null || call.seq <= seen) return;
      seen = call.seq;
      reload();
    });
  }, [feed, scheduleId, reload]);
}

/**
 * FW-06: the schedule form in the schedule's tab. "Save" keeps the tab open with the saved values, a change the agent
 * made in the chat starts the form again with the new ones, dropping unsaved edits, and "Cancel" closes the tab. While
 * reading that change fails, a line offers "Try again" and the old values cannot be saved over it. A notice stands above the fields while the conversation's last call on the schedule took full access away; a deleted
 * schedule reads as «no longer exists».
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
    useReadErrors(),
  );
  useReloadOnScheduleCall(scheduleId, read.reload);
  // The tab reads again only after the agent's change, so a failed re-read means the form is older than the schedule.
  const outdated = read.status === 'ready' && read.error !== undefined;
  // The schedule of the last read or save, whichever is later; `count` starts the form again with each.
  const [shown, setShown] = useState({
    read: read.data,
    schedule: read.data,
    count: 0,
  });
  if (read.data !== shown.read)
    setShown({
      read: read.data,
      schedule: read.data,
      count: shown.count + 1,
    });
  const accessDropped = useFeedSelector(
    (state) =>
      lastScheduleCallOf(state.view, scheduleId)?.accessDropped === true,
    false,
  );
  return (
    <TabState
      resource={{ ...read, data: shown.schedule }}
      gone="schedule"
      isNotFound={isNotFound}
      onClose={onClose}
    >
      {(schedule) => (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {outdated && <TabReloadError onRetry={read.reload} />}
          <div className="flex min-w-0 items-center justify-between gap-3">
            <h2 className="min-w-0 truncate text-heading font-semibold">
              {schedule.name}
            </h2>
            <ShellLink
              href={schedulePath(schedule.id)}
              className="text-muted-foreground hover:text-foreground shrink-0 text-ui underline underline-offset-2"
            >
              {t('tab.details')}
            </ShellLink>
          </div>
          {accessDropped && schedule.access === 'read' && (
            <p className="text-foreground text-ui">{t('tab.accessDropped')}</p>
          )}
          <ScheduleForm
            // New values start the form again, the consent unticked.
            key={shown.count}
            mode={{ kind: 'edit', schedule }}
            outdated={outdated}
            onSaved={(schedule) =>
              setShown((current) => ({
                ...current,
                schedule,
                count: current.count + 1,
              }))
            }
            onCancel={onClose}
          />
        </div>
      )}
    </TabState>
  );
}
