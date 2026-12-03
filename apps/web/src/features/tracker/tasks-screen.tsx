'use client';

import {
  Fragment,
  useEffect,
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ClockAlertIcon,
  ListChecksIcon,
  LoaderCircle,
  PlusIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  THREAD_TITLE_MAX_LENGTH,
  type TrackerTaskStatus,
  type TrackerTaskSummary,
} from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { LoadError } from '@/components/data-table';
import { ConversationStateLabel } from '@/components/agent-status';
import { PageHeader } from '@/components/page-header';
import { useShellServices } from '@/features/shell/shell-actions';
import { ShellLink } from '@/components/shell-link';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useReloadOnAnyChange } from '@/features/shell/use-reload-on-any-change';
import { useResource } from '@/hooks/use-resource';
import { formatDay, formatListTime, localDate } from '@/i18n/formats';
import { describeApiError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import { logger } from '@/lib/logger';
import { trackerTaskPath } from '@/lib/shell-route';
import { startTimer } from '@/lib/timer';
import { trackerApi } from '@/features/tracker/tracker-api';
import { describeTrackerError } from '@/features/tracker/tracker-errors';
import { cn } from '@/lib/utils';
import {
  TRACKER_STATUSES,
  TrackerStatusGlyph,
  TrackerStatusIcon,
} from './tracker-status';
import { PageContainer } from '@/components/page-container';
import { isOverdue } from './overdue';
import {
  TrackerDueIcon,
  TrackerPriorityIcon,
  TrackerSubtaskCount,
} from './tracker-fields';
import { shownLabels, TrackerLabelsText } from './tracker-labels';

/** The filter's value: "Open" or one status (UXRD TT-02). */
type Filter = 'open' | TrackerTaskStatus;

const SKELETON_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-3/4', 'w-1/3', 'w-2/3'];

/**
 * TT-02 – TT-04 "Tasks": the employee's tasks, the open ones by group, one status alone when the filter names it.
 * The filter lives while the page is open, so a return shows "Open" (KD-3). Read on open, after a new task and
 * on any conversation's state, row or deletion (KD-2): an agent's report changes a task through its conversation.
 */
export function TasksScreen() {
  const t = useTranslations('tracker');
  const [filter, setFilter] = useState<Filter>('open');
  const list = useResource(
    () => trackerApi.list(filter === 'open' ? null : filter),
    `tracker:${filter}`,
    'tracker',
  );
  useReloadOnAnyChange(list.reload);

  // UXRD, focus order: after the move to the page, and after a task was deleted, focus lands on its h1.
  useEffect(() => {
    focusShellTarget('page-title');
  }, []);

  /** DC-W1: a new task shows in "To do" of "Open"; another filter switches there and reads with it. */
  const onCreated = (): void => {
    if (filter === 'open') list.reload();
    else setFilter('open');
  };

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('list.title')}>
        <FilterSelect value={filter} onChange={setFilter} />
      </PageHeader>
      <div className="flex flex-col gap-4">
        <NewTaskField onCreated={onCreated} />
        {list.status === 'error' ? (
          <LoadError message={t('list.loadFailed')} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <ListSkeleton />
        ) : (
          <TaskList filter={filter} tasks={list.data.tasks} />
        )}
      </div>
    </PageContainer>
  );
}

/** TT-02: "Show" — "Open", then the six statuses with their icons. */
function FilterSelect({
  value,
  onChange,
}: {
  value: Filter;
  onChange: (filter: Filter) => void;
}) {
  const t = useTranslations('tracker');
  const items: { value: Filter; label: string }[] = [
    { value: 'open', label: t('list.open') },
    ...TRACKER_STATUSES.map((status) => ({
      value: status,
      label: t(`status.${status}`),
    })),
  ];
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const picked = items.find((item) => item.value === next);
        if (picked !== undefined) onChange(picked.value);
      }}
      items={items}
    >
      <SelectTrigger
        size="sm"
        aria-label={t('list.filter')}
        className="w-full md:w-48"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.value === 'open' ? (
              <ListChecksIcon aria-hidden className="text-muted-foreground" />
            ) : (
              <TrackerStatusGlyph status={item.value} />
            )}
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * TT-04: Enter creates a task with the typed title; an empty field creates nothing, Esc clears it. While the
 * request runs the field is read-only, not disabled, so focus stays in it; a refusal keeps the text.
 */
function NewTaskField({ onCreated }: { onCreated: () => void }) {
  const t = useTranslations('tracker.list');
  const tErrors = useTranslations('errors');
  const { announcer } = useShellServices();
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const errorId = useId();

  async function create(): Promise<void> {
    const trimmed = title.trim();
    if (creating || trimmed === '') return;
    setCreating(true);
    setError(null);
    const durationMs = startTimer();
    try {
      const task = await trackerApi.create({ title: trimmed, description: '' });
      logger.info('tracker: task created', {
        taskId: task.id,
        durationMs: durationMs(),
      });
      setTitle('');
      announcer
        .getState()
        .announce('tracker.list.created', { title: task.title });
      onCreated();
    } catch (cause) {
      logger.warn('tracker: create refused', {
        durationMs: durationMs(),
        ...describeApiError(cause),
      });
      setError(describeTrackerError(tErrors, cause, { where: 'create' }).text);
    } finally {
      setCreating(false);
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setTitle('');
      setError(null);
      return;
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void create();
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="relative flex items-center">
        <PlusIcon
          aria-hidden
          className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground"
        />
        <Input
          aria-label={t('newTask')}
          placeholder={t('newTask')}
          maxLength={THREAD_TITLE_MAX_LENGTH}
          value={title}
          readOnly={creating}
          aria-busy={creating || undefined}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={onKeyDown}
          className="pr-9 pl-8"
        />
        {creating && (
          <LoaderCircle
            aria-hidden
            className="absolute right-2.5 size-4 animate-spin text-muted-foreground"
          />
        )}
      </div>
      {error !== null && (
        <p id={errorId} className={cn(CAPTION, 'text-destructive')}>
          {error}
        </p>
      )}
    </div>
  );
}

/** TT-03, tracker-list.md: the grouped variant for "Open", the one-status variant for a status, or the empty state. */
function TaskList({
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
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const time = formatListTime(format, task.updatedAt);
  const statusLabel = t(`status.${task.status}`);
  const closed = task.status === 'done' || task.status === 'cancelled';
  const overdue = isOverdue(task, localDate(new Date()));
  const due = task.dueDate === null ? null : formatDay(format, task.dueDate);
  const stateLabel =
    task.state === null ? null : tThread(`state.${task.state}`);
  const counted = task.subtaskCounts.total > 0;
  const { shown: labels, more } = shownLabels(task.labels);
  // The narrow variant's second line: an empty part drops out with its separator.
  const narrowParts: ReactNode[] = [
    statusLabel,
    due !== null && overdue ? (
      <span className="text-destructive">
        <ClockAlertIcon className="mr-0.5 inline size-3 align-[-2px]" />
        {due}
      </span>
    ) : (
      due
    ),
    task.priority === 'none' ? null : t(`priority.${task.priority}`),
    counted ? t('row.subtasksDone', task.subtaskCounts) : null,
    stateLabel,
    time,
  ].filter((part) => part !== null);

  return (
    <li className="border-b border-border">
      <ShellLink
        href={trackerTaskPath(task.id)}
        className="flex min-h-11 items-center gap-2 rounded-md px-1 focus-inset hover:bg-state-hover @3xl:min-h-8 touch:@3xl:min-h-10"
      >
        <span className="sr-only">
          {task.title}, {statusLabel}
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
          {counted && t('row.subtasksMark', task.subtaskCounts)}
          {task.state !== null && tThread(`stateMark.${task.state}`)}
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
                  closed ? 'text-muted-foreground' : 'text-foreground',
                )}
              >
                {task.title}
              </span>
            </span>
            <span className="hidden min-w-0 @3xl:flex">
              <TrackerLabelsText labels={task.labels} />
            </span>
          </span>
          <span className="truncate text-xs leading-4 text-muted-foreground @3xl:hidden">
            {narrowParts.map((part, index) => (
              <Fragment key={index}>
                {index > 0 && ' · '}
                {part}
              </Fragment>
            ))}
          </span>
          {task.labels.length > 0 && (
            <span className="flex min-w-0 pt-0.5 @3xl:hidden">
              <TrackerLabelsText labels={task.labels} />
            </span>
          )}
        </span>
        <span className="hidden w-4 shrink-0 justify-center @3xl:flex">
          <TrackerPriorityIcon priority={task.priority} />
        </span>
        <span className="hidden w-18 shrink-0 @3xl:flex">
          {task.dueDate !== null && (
            <TrackerDueIcon dueDate={task.dueDate} overdue={overdue} />
          )}
        </span>
        <span className="hidden w-12 shrink-0 @3xl:flex">
          <TrackerSubtaskCount counts={task.subtaskCounts} />
        </span>
        <span className="hidden w-32 shrink-0 @3xl:flex">
          {task.state !== null && stateLabel !== null && (
            <ConversationStateLabel state={task.state} label={stateLabel} />
          )}
        </span>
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

/** tracker-list.md «Empty»: the icon, the line and the hint at the centre of the area. */
function EmptyList({ title, hint }: { title: string; hint?: string }) {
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
    </div>
  );
}

/** tracker-list.md «Loading»: a heading skeleton and six rows of different widths. */
function ListSkeleton() {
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
