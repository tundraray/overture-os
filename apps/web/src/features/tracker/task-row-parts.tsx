'use client';

import { Fragment } from 'react';
import { ClockAlertIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { TrackerTaskSummary } from '@overture-os/contracts';
import { ConversationStateLabel } from '@/components/agent-status';
import { formatDay, localDate } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import { isOverdue } from './overdue';
import { TrackerDueIcon, TrackerPriorityIcon } from './tracker-fields';

/** What a row of the tracker list (tracker-list.md) — a task's or a subtask's — tells of its task, read once. */
export type TaskRowFacts = {
  statusLabel: string;
  /** Done or cancelled: the title in the muted color. */
  closed: boolean;
  /** The formatted due day. */
  due: string | null;
  overdue: boolean;
  stateLabel: string | null;
};

export function useTaskRowFacts(task: TrackerTaskSummary): TaskRowFacts {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  return {
    statusLabel: t(`status.${task.status}`),
    closed: task.status === 'done' || task.status === 'cancelled',
    due: task.dueDate === null ? null : formatDay(format, task.dueDate),
    overdue: isOverdue(task, localDate(new Date())),
    stateLabel: task.state === null ? null : tThread(`state.${task.state}`),
  };
}

/**
 * The narrow variant's second line: status, due date, priority, the done subtasks, the conversations' state and,
 * when given, the time of the last change; an empty part drops out with its separator.
 */
export function TaskNarrowLine({
  task,
  facts,
  time,
}: {
  task: TrackerTaskSummary;
  facts: TaskRowFacts;
  time?: string;
}) {
  const t = useTranslations('tracker');
  const parts = [
    facts.statusLabel,
    facts.due !== null && facts.overdue ? (
      <span className="text-destructive">
        <ClockAlertIcon className="mr-0.5 inline size-3 align-[-2px]" />
        {facts.due}
      </span>
    ) : (
      facts.due
    ),
    task.priority === 'none' ? null : t(`priority.${task.priority}`),
    task.subtaskCounts.total > 0
      ? t('row.subtasksDone', task.subtaskCounts)
      : null,
    facts.stateLabel,
    time ?? null,
  ].filter((part) => part !== null);
  return (
    <span className="truncate text-xs leading-4 text-muted-foreground @3xl:hidden">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && ' · '}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

/** The wide variant's priority column; an empty field keeps its slot. */
export function TaskPriorityCell({ task }: { task: TrackerTaskSummary }) {
  return (
    <span className="hidden w-4 shrink-0 justify-center @3xl:flex">
      <TrackerPriorityIcon priority={task.priority} />
    </span>
  );
}

/** The wide variant's due date column. */
export function TaskDueCell({
  task,
  facts,
}: {
  task: TrackerTaskSummary;
  facts: TaskRowFacts;
}) {
  return (
    <span className="hidden w-18 shrink-0 @3xl:flex">
      {task.dueDate !== null && (
        <TrackerDueIcon dueDate={task.dueDate} overdue={facts.overdue} />
      )}
    </span>
  );
}

/** The wide variant's column of the conversations' state. */
export function TaskStateCell({
  task,
  facts,
}: {
  task: TrackerTaskSummary;
  facts: TaskRowFacts;
}) {
  return (
    <span className="hidden w-32 shrink-0 @3xl:flex">
      {task.state !== null && facts.stateLabel !== null && (
        <ConversationStateLabel state={task.state} label={facts.stateLabel} />
      )}
    </span>
  );
}

/**
 * The parent of a subtask before its title, "{parent} ›" in `--muted-foreground` (tracker-list.md, tracker-board.md,
 * Anatomy 3): only the parent's title truncates, so the separator stays visible. Decorative.
 */
export function TaskParentPrefix({
  title,
  className,
}: {
  title: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      title={title}
      className={cn('flex min-w-0 text-muted-foreground', className)}
    >
      <span className="truncate">{title}</span>
      <span className="shrink-0 px-1">›</span>
    </span>
  );
}
