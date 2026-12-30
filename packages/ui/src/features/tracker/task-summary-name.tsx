'use client';

import { useTranslations } from 'use-intl';

import type {
  TrackerTaskStatus,
  TrackerTaskSummary,
} from '@overture-os/contracts';

import { shownLabels } from './tracker-labels';

/**
 * The hidden name of a task's link in a list row or on a board card, in the order of MC-9: "{title}, {status}", then
 * the parent, priority, due date, labels, done subtasks and the conversations' state; an empty field says nothing.
 * `due` — the formatted due day; `status` — the one on screen, a moved card's pending one.
 */
export function TaskSummaryName({
  task,
  status,
  due,
  overdue,
}: {
  task: TrackerTaskSummary;
  status: TrackerTaskStatus;
  due: string | null;
  overdue: boolean;
}) {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  const { shown: labels, more } = shownLabels(task.labels);
  return (
    <>
      {task.title}, {t(`status.${status}`)}
      {task.parent !== null &&
        t('row.parentMark', { title: task.parent.title })}
      {task.priority !== 'none' && t(`row.priorityMark.${task.priority}`)}
      {due !== null &&
        t(overdue ? 'row.overdueMark' : 'row.dueMark', { date: due })}
      {labels.length > 0 &&
        t('row.labelsMark', {
          labels: [
            ...labels,
            ...(more > 0 ? [t('row.moreLabels', { count: more })] : []),
          ].join(', '),
        })}
      {task.subtaskCounts.total > 0 &&
        t('row.subtasksMark', task.subtaskCounts)}
      {task.state !== null && tThread(`stateMark.${task.state}`)}
    </>
  );
}
