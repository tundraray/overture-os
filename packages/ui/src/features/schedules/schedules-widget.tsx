'use client';

import { ClockIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';

import type { ScheduleView } from '@overture-os/contracts';

import {
  itemsOfResource,
  OverviewList,
  OverviewWidget,
  ROW_BUTTON,
  RowLine,
  rowName,
  type WidgetItems,
} from '../../overview-widget';
import { usePanelControls } from '../chat/cards/compact-card';
import { useOpenTab } from '../chat/feed/feed-context';

import { nextRunLine, useScheduleList } from './schedule-parts';

/** A schedule of this conversation that still runs or waits to resume. */
const shownSchedule = (schedule: ScheduleView, threadId: string): boolean =>
  schedule.conversation?.id === threadId &&
  (schedule.state === 'active' || schedule.state === 'paused');

/** The conversation's schedules for the panel's Overview, by their next run. */
export const useThreadSchedules = (
  threadId: string,
): WidgetItems<ScheduleView> =>
  itemsOfResource(useScheduleList(), (list) =>
    list.schedules.filter((schedule) => shownSchedule(schedule, threadId)),
  );

/** «Schedules»: this conversation's active and paused schedules by their next run; a row opens the schedule's tab. */
export function SchedulesWidget({
  widget,
}: {
  widget: WidgetItems<ScheduleView>;
}) {
  const t = useTranslations('shell.panel.overview');
  const tSchedules = useTranslations('schedules');
  const format = useFormatter();
  const openSchedule = useOpenTab('schedule');
  const controls = usePanelControls();
  return (
    <OverviewWidget
      Icon={ClockIcon}
      heading={t('schedules')}
      widget={widget}
      count={(schedules) => String(schedules.length)}
    >
      {(schedules) => (
        <OverviewList items={schedules} keyOf={(schedule) => schedule.id}>
          {(schedule) => {
            const when = nextRunLine(tSchedules, format, schedule);
            const row = (
              <RowLine
                icon={
                  <ClockIcon
                    aria-hidden
                    className="text-muted-foreground size-3.5"
                  />
                }
                text={schedule.name}
                aside={when}
              />
            );
            if (openSchedule === null) return row;
            return (
              <button
                type="button"
                aria-label={rowName(schedule.name, when)}
                aria-controls={controls}
                onClick={(event) =>
                  openSchedule(
                    {
                      kind: 'schedule',
                      scheduleId: schedule.id,
                      name: schedule.name,
                    },
                    event.currentTarget,
                  )
                }
                className={ROW_BUTTON}
              >
                {row}
              </button>
            );
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}
