'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ClockIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { schedulePath, type ScheduleView } from '@overture-os/contracts';
import {
  DataTable,
  resourceTableState,
  type DataTableColumn,
  type DataTableRow,
} from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import type { SchedulesTranslator } from '@/i18n/catalog';
import type { Formatter } from '@/i18n/formats';
import { focusShellTarget } from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import { nextRunLine, ruleLine, useScheduleList } from './schedule-parts';
import { ScheduleDialog } from './schedule-dialog';
import { PageContainer } from '@/components/page-container';

/**
 * SH-04 "Schedules" (chat-scheduling SP-01, SP-03): the user's schedules in the server's order — active by the
 * next run, then paused, then completed. A row is the name and one line, the same at every width; it opens the
 * schedule's conversation, and "Details" its page. Read on open, on every live change and shortly after the
 * nearest next term, so a new trigger or a pause the pass made shows while the page is open.
 */
export function SchedulesScreen() {
  const t = useTranslations('schedules');
  const format = useFormatter();
  const router = useRouter();
  const list = useScheduleList();
  const [creating, setCreating] = useState(false);

  // UXRD, focus order: after the move to the page, and after a schedule was deleted, focus lands on its h1.
  useEffect(() => {
    focusShellTarget('page-title');
  }, []);

  const columns: readonly DataTableColumn[] = [
    { header: t('list.columns.schedule') },
  ];
  const state = resourceTableState(list, t('list.loadFailed'), (data) => ({
    rows: data.schedules.map((schedule) => ({
      ...rowOf(schedule, t, format),
      actions: [
        {
          label: t('list.details'),
          onSelect: () => router.push(schedulePath(schedule.id)),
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
