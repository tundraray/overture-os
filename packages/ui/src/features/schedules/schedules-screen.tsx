'use client';

import { useEffect, useState } from 'react';
import { ClockIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { schedulePath, type ScheduleView } from '@overture-os/contracts';
import { threadPath } from '@overture-os/client';
import { useAppPlatform } from '../../app-platform';
import { Button } from '../../button';
import {
  DataTable,
  resourceTableState,
  type DataTableColumn,
  type DataTableResult,
  type DataTableRow,
} from '../../data-table';
import { focusShellTarget } from '../../focus';
import type { Formatter } from '../../formats';
import { useAnnounceRefusals } from '../../lib/shell/use-announce-refusals';
import { PageContainer } from '../../page-container';
import { PageHeader } from '../../page-header';
import type { SchedulesTranslator } from '../../translators';
import { ScheduleDialog } from './schedule-dialog';
import {
  nextRunLine,
  ruleLine,
  scheduleRefusalText,
  useScheduleList,
} from './schedule-parts';

/**
 * The page "Schedules": the user's schedules in the server's order — active by the next run, then paused, then
 * completed. A row is the name and one line, the same at every width; it opens the schedule's conversation, and
 * "Details" its page. While the last trigger was refused, its reason stands under the row; one that appears or
 * changes on the open page is announced.
 */
export function SchedulesScreen() {
  const t = useTranslations('schedules');
  const format = useFormatter();
  const { navigate, logger } = useAppPlatform();
  const list = useScheduleList();
  const tAnnounce = useTranslations('announce');
  useAnnounceRefusals(
    list.data?.schedules.map(({ id, name, lastRun }) => ({
      id,
      name,
      refusal: lastRun?.refusal ?? null,
    })),
    ({ name }, refusal) => ({
      key: 'announce.scheduleRefused',
      values: { name, reason: scheduleRefusalText(t, refusal) },
    }),
  );
  const [creating, setCreating] = useState(false);

  // UXRD, focus order: after the move to the page, and after a schedule was deleted, focus lands on its h1.
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [logger]);

  /** The line under a schedule whose last trigger was refused; a screen reader hears the schedule's name in it. */
  const refusalLine = ({
    name,
    lastRun,
  }: ScheduleView): DataTableResult | undefined => {
    const refusal = lastRun?.refusal ?? null;
    if (refusal === null) return undefined;
    const reason = scheduleRefusalText(t, refusal);
    return {
      state: 'standing_failure',
      text: t('notSent', { reason }),
      announcement: tAnnounce('scheduleRefused', { name, reason }),
    };
  };

  const columns: readonly DataTableColumn[] = [
    { header: t('list.columns.schedule') },
  ];
  const state = resourceTableState(list, t('list.loadFailed'), (data) => ({
    rows: data.schedules.map((schedule) => ({
      ...rowOf(schedule, t, format),
      result: refusalLine(schedule),
      actions: [
        {
          label: t('list.details'),
          onSelect: () => navigate(schedulePath(schedule.id)),
        },
      ],
    })),
    empty: {
      Icon: ClockIcon,
      title: t('list.emptyTitle'),
      description: t('list.emptyHint'),
    },
  }));

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('list.title')}>
        <Button
          size="sm"
          className="w-full md:w-auto"
          onClick={() => setCreating(true)}
        >
          {t('list.create')}
        </Button>
      </PageHeader>
      <DataTable caption={t('list.title')} columns={columns} state={state} />
      <ScheduleDialog
        mode={{ kind: 'create' }}
        open={creating}
        onOpenChange={setCreating}
        onSaved={list.reload}
      />
    </PageContainer>
  );
}

/**
 * SP-03: where a row leads — the schedule's conversation, else the last run's (a new-conversation schedule), else the
 * schedule's page when there is no conversation yet or it is deleted (AC-09.3 – AC-09.5).
 */
function rowHref(schedule: ScheduleView): string {
  if (schedule.conversation !== null && !schedule.conversation.deleted)
    return threadPath(schedule.conversation.id);
  const lastConversation = schedule.lastRun?.conversationId ?? null;
  return lastConversation === null
    ? schedulePath(schedule.id)
    : threadPath(lastConversation);
}

/** MC-3: "{next run or state} · {rule} · {access}", the time in the schedule's zone. */
function rowOf(
  schedule: ScheduleView,
  t: SchedulesTranslator,
  format: Formatter,
): Omit<DataTableRow, 'actions'> {
  const line = [
    nextRunLine(t, format, schedule),
    ruleLine(t, format, schedule.rule),
    t(`dialog.access.${schedule.access}`),
  ].join(' · ');
  return {
    key: schedule.id,
    name: schedule.name,
    href: rowHref(schedule),
    cells: [
      // The table's cells do not wrap; this one does, so the access level at the line's end stays in view at 360 px.
      <span
        key="schedule"
        className="flex min-w-0 flex-col py-1 whitespace-normal"
      >
        <span className="wrap-break-word">{schedule.name}</span>
        {/* The link reads "{name}, {second line}" (UXRD Accessibility, SP-03). */}
        <span className="sr-only">, </span>
        <span className="text-caption wrap-break-word text-muted-foreground">
          {line}
        </span>
      </span>,
    ],
  };
}
