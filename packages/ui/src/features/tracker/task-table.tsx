'use client';

import { useTranslations } from 'use-intl';

import {
  trackerTaskPath,
  type TrackerTaskListResponse,
  type TrackerTaskSummary,
} from '@overture-os/contracts';

import { RECORD_KIND_ICON } from '../../composer-records';
import { ConversationStateGlyph } from '../../conversation-state';
import {
  DataTable,
  resourceTableState,
  type DataTableRow,
} from '../../data-table';
import { TRACKER_ICON } from '../../tracker-icon';
import type { Resource } from '../../use-resource';

import { repeatsText } from './rule-text';
import { TaskStateLabel } from './tracker-status';
import { useNextRunText } from './use-next-run-text';
import { useRefusalText } from './use-run-problem';

/** The tasks with their next run or state and how they repeat; `openId` — the task open beside the table. */
export function TaskTable({
  list,
  openId,
  narrowed,
}: {
  list: Resource<TrackerTaskListResponse>;
  openId: string | null;
  /** A search or a filter is applied. */
  narrowed: boolean;
}) {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  const nextRunText = useNextRunText();
  const refusalText = useRefusalText();

  const rowOf = (task: TrackerTaskSummary): DataTableRow => {
    const next = nextRunText(task);
    const repeats = repeatsText(t, task.when);

    const refused =
      task.lastRefusal === null ? null : refusalText(task.lastRefusal);

    return {
      key: task.id,
      name: task.title,
      href: trackerTaskPath(task.id),
      current: task.id === openId,
      Icon: RECORD_KIND_ICON[task.agent?.kind ?? 'agent'],
      cells: [
        <span key="title" className="flex min-w-0 items-center gap-1">
          <span title={task.title} className="truncate">
            {task.title}
          </span>
          {task.unread && (
            <ConversationStateGlyph
              state="new_answer"
              label={tThread('state.new_answer')}
            />
          )}
          <span className="sr-only">
            {t('list.rowRest', {
              state: next ?? t(`state.${task.state}`),
              repeats,
              unread: String(task.unread),
            })}
          </span>
        </span>,
        next === null ? (
          <TaskStateLabel key="next" state={task.state} />
        ) : (
          <span
            key="next"
            className="inline-block tabular-nums first-letter:uppercase"
          >
            {next}
          </span>
        ),
        <span key="repeats" className="text-muted-foreground">
          {repeats}
        </span>,
      ],
      result:
        refused === null
          ? undefined
          : { state: 'standing_failure', text: refused, announcement: refused },
    };
  };

  return (
    <DataTable
      caption={t('list.title')}
      columns={[
        { header: t('list.task') },
        { header: t('list.next') },
        { header: t('list.repeats') },
      ]}
      state={resourceTableState(list, t('list.loadFailed'), (tasks) => ({
        rows: tasks.map(rowOf),
        empty: {
          Icon: TRACKER_ICON,
          title: t('list.emptyTitle'),
          description: t('list.emptyHint'),
        },
        noMatches: narrowed ? t('list.noMatches') : undefined,
      }))}
      twoLines
    />
  );
}
