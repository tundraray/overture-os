'use client';

import type { ReactNode } from 'react';
import { ListChecksIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type {
  TrackerTaskStatus,
  TrackerTaskSummary,
} from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { Skeleton } from '@/components/ui/skeleton';
import { formatListTime } from '@/i18n/formats';
import { trackerTaskPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { TrackerStatusIcon } from './tracker-status';
import { TaskSummaryName } from './task-summary-name';
import {
  TaskDueCell,
  TaskNarrowLine,
  TaskPriorityCell,
  TaskStateCell,
  useTaskRowFacts,
} from './task-row-parts';
import { TrackerSubtaskCount } from './tracker-fields';
import { TrackerLabelsText } from './tracker-labels';

/** The filter's value: "Open" or one status (UXRD TT-02). */
export type Filter = 'open' | TrackerTaskStatus;

const SKELETON_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-3/4', 'w-1/3', 'w-2/3'];

/** TT-03, tracker-list.md: the grouped variant for "Open", the one-status variant for a status, or the empty state. */
export function TaskList({
  filter,
  tasks,
}: {
  filter: Filter;
  tasks: readonly TrackerTaskSummary[];
}) {
  const t = useTranslations('tracker');
  if (tasks.length === 0)
    return filter === 'open' ? (
      <EmptyList
        title={t('list.emptyOpenTitle')}
        hint={t('list.emptyOpenHint')}
      />
    ) : (
      <EmptyList
        title={t('list.emptyStatus', { status: t(`status.${filter}`) })}
      />
    );
  if (filter !== 'open')
    return <TaskRows label={t(`status.${filter}`)} tasks={tasks} />;
  return (
    <div className="flex flex-col gap-4">
      {groupOpenTasks(tasks).map((group) => (
        <section key={group.status} className="flex flex-col">
          <h2 className="flex h-6 items-center text-xs leading-4 text-subtle-foreground tabular-nums">
            {t('list.group', {
              status: t(`status.${group.status}`),
              count: group.tasks.length,
            })}
          </h2>
          <TaskRows tasks={group.tasks} />
        </section>
      ))}
    </div>
  );
}

function TaskRows({
  label,
  tasks,
}: {
  /** The list's name when no group heading names it. */
  label?: string;
  tasks: readonly TrackerTaskSummary[];
}) {
  return (
    <ul aria-label={label} className="flex flex-col">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </ul>
  );
}

/**
 * One row (tracker-list.md, TX-04): status, the parent of a subtask, title, labels, priority, due date, the done
 * subtasks, the conversations' state, the time of the last change; an empty field takes no place in the text and
 * keeps its slot in the columns. From 768 px of the list's width in columns, below in lines (the narrow variant).
 * The link's name tells them in hidden text in the order of MC-9; the visible parts are decorative.
 */
function TaskRow({ task }: { task: TrackerTaskSummary }) {
  const t = useTranslations('tracker');
  const format = useFormatter();
  const facts = useTaskRowFacts(task);
  const time = formatListTime(format, task.updatedAt);

  return (
    <li className="border-b border-border">
      <ShellLink
        href={trackerTaskPath(task.id)}
        className="flex min-h-11 items-center gap-2 rounded-md px-1 focus-inset hover:bg-state-hover @3xl:min-h-8 touch:@3xl:min-h-10"
      >
        <span className="sr-only">
          <TaskSummaryName
            task={task}
            status={task.status}
            due={facts.due}
            overdue={facts.overdue}
          />
          {t('list.changed', { time })}
        </span>
        <TrackerStatusIcon status={task.status} />
        <span aria-hidden className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex min-w-0 shrink items-center text-sm leading-5">
              {task.parent !== null && (
                <span
                  title={task.parent.title}
                  className="max-w-[40%] shrink-0 truncate pr-1 text-muted-foreground"
                >
                  {t('row.parent', { title: task.parent.title })}
                </span>
              )}
              <span
                title={task.title}
                className={cn(
                  'truncate',
                  facts.closed ? 'text-muted-foreground' : 'text-foreground',
                )}
              >
                {task.title}
              </span>
            </span>
            <span className="hidden min-w-0 @3xl:flex">
              <TrackerLabelsText labels={task.labels} />
            </span>
          </span>
          <TaskNarrowLine task={task} facts={facts} time={time} />
          {task.labels.length > 0 && (
            <span className="flex min-w-0 pt-0.5 @3xl:hidden">
              <TrackerLabelsText labels={task.labels} />
            </span>
          )}
        </span>
        <TaskPriorityCell task={task} />
        <TaskDueCell task={task} facts={facts} />
        <span className="hidden w-12 shrink-0 @3xl:flex">
          <TrackerSubtaskCount counts={task.subtaskCounts} />
        </span>
        <TaskStateCell task={task} facts={facts} />
        <span
          aria-hidden
          className="hidden w-24 shrink-0 text-right text-xs leading-4 text-muted-foreground tabular-nums @3xl:block"
        >
          {time}
        </span>
      </ShellLink>
    </li>
  );
}

/** tracker-list.md «Empty»: the icon, the line, the hint and an action at the centre of the area. */
export function EmptyList({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1 py-12 text-center">
      <ListChecksIcon
        aria-hidden
        className="mb-2 size-6 text-muted-foreground"
      />
      <p className="text-sm leading-5 text-foreground">{title}</p>
      {hint !== undefined && (
        <p className="text-xs leading-4 text-muted-foreground">{hint}</p>
      )}
      {children !== undefined && <div className="mt-2">{children}</div>}
    </div>
  );
}

/** tracker-list.md «Loading»: a heading skeleton and six rows of different widths. */
export function ListSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-2">
      <Skeleton aria-hidden className="h-3 w-32" />
      {SKELETON_WIDTHS.map((width) => (
        <Skeleton key={width} aria-hidden className={cn('h-5', width)} />
      ))}
    </div>
  );
}

/** UXRD KD-2: the open statuses, what waits for the employee first. */
const OPEN_GROUPS: readonly TrackerTaskStatus[] = [
  'needs_decision',
  'in_review',
  'in_progress',
  'todo',
];

type TaskGroup = {
  status: TrackerTaskStatus;
  tasks: TrackerTaskSummary[];
};

/**
 * The open tasks by group (task-tracker KD-3): the groups in the order of UXRD KD-2, no empty group, and inside a
 * group the server's order — recently changed first.
 */
function groupOpenTasks(tasks: readonly TrackerTaskSummary[]): TaskGroup[] {
  return OPEN_GROUPS.map((status) => ({
    status,
    tasks: tasks.filter((task) => task.status === status),
  })).filter((group) => group.tasks.length > 0);
}
