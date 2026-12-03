'use client';

import { Fragment, useId, useRef, useState, type ReactNode } from 'react';
import { BotIcon, ClockAlertIcon, LoaderCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type {
  ChipRecord,
  TrackerTaskSummary,
  TrackerTaskView,
} from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { ConversationStateLabel } from '@/components/agent-status';
import { ShellLink } from '@/components/shell-link';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { formatDay, localDate } from '@/i18n/formats';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { trackerTaskPath } from '@/lib/shell-route';
import { startTimer } from '@/lib/timer';
import { cn } from '@/lib/utils';
import { DelegateDialog } from './delegate-dialog';
import { NewTaskField } from './new-task-field';
import { isOverdue } from './overdue';
import { trackerApi } from './tracker-api';
import { describeTrackerError } from './tracker-errors';
import { TrackerDueIcon, TrackerPriorityIcon } from './tracker-fields';
import { TrackerStatusIcon } from './tracker-status';

/**
 * TX-08 "Subtasks" of a top-level task (tracker-extras KD-7): the heading with the done count, the rows in the
 * server's order, then "New subtask". The screen re-reads the task after a subtask is created or delegated.
 */
export function TaskSubtasks({
  task,
  agents,
  onChanged,
}: {
  task: TrackerTaskView;
  agents: readonly ChipRecord[];
  onChanged: () => void;
}) {
  const t = useTranslations('tracker');
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center gap-2">
        <h2 id={headingId} className="text-sm leading-5 font-medium">
          {t('subtasks.title')}
        </h2>
        {task.subtaskCounts.total > 0 && (
          <span className={cn(CAPTION, 'text-muted-foreground tabular-nums')}>
            {t('row.subtasksDone', task.subtaskCounts)}
          </span>
        )}
      </div>
      {task.subtasks.length === 0 ? (
        <p className={cn(CAPTION, 'text-muted-foreground')}>
          {t('subtasks.empty')}
        </p>
      ) : (
        <ul aria-labelledby={headingId} className="flex flex-col">
          {task.subtasks.map((subtask) => (
            <SubtaskRow
              key={subtask.id}
              subtask={subtask}
              agents={agents}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
      <NewTaskField parentId={task.id} onCreated={onChanged} />
    </section>
  );
}

/**
 * The "Subtasks" variant of the tracker list row (tracker-list.md): status, title, priority, due date and the
 * conversations' state; the link's name tells them in hidden text (MC-9). "Delegate to agent" stands next to the
 * link: it reads the subtask's view first, since the dialog starts from its last agent and warns of a working chat.
 */
function SubtaskRow({
  subtask,
  agents,
  onChanged,
}: {
  subtask: TrackerTaskSummary;
  agents: readonly ChipRecord[];
  onChanged: () => void;
}) {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [reading, setReading] = useState(false);
  const [view, setView] = useState<TrackerTaskView | null>(null);
  const statusLabel = t(`status.${subtask.status}`);
  const closed = subtask.status === 'done' || subtask.status === 'cancelled';
  const overdue = isOverdue(subtask, localDate(new Date()));
  const due =
    subtask.dueDate === null ? null : formatDay(format, subtask.dueDate);
  const stateLabel =
    subtask.state === null ? null : tThread(`state.${subtask.state}`);
  const delegateName = t('subtasks.delegateName', { title: subtask.title });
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
    subtask.priority === 'none' ? null : t(`priority.${subtask.priority}`),
    stateLabel,
  ].filter((part) => part !== null);

  async function openDelegation(): Promise<void> {
    if (reading) return;
    setReading(true);
    const durationMs = startTimer();
    try {
      setView(await trackerApi.get(subtask.id));
    } catch (cause) {
      logger.warn('tracker: subtask read refused', {
        taskId: subtask.id,
        durationMs: durationMs(),
        ...describeApiError(cause),
      });
      toast.error(
        describeTrackerError(tErrors, cause, {
          where: 'delegate',
          agentName: null,
        }).text,
      );
      onChanged();
    } finally {
      setReading(false);
    }
  }

  return (
    <li className="group/row flex items-center gap-1 border-b border-border">
      <ShellLink
        href={trackerTaskPath(subtask.id)}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-1 focus-inset hover:bg-state-hover @3xl:min-h-8 touch:@3xl:min-h-10"
      >
        <span className="sr-only">
          {subtask.title}, {statusLabel}
          {subtask.priority !== 'none' &&
            t(`row.priorityMark.${subtask.priority}`)}
          {due !== null &&
            t(overdue ? 'row.overdueMark' : 'row.dueMark', { date: due })}
          {subtask.state !== null && tThread(`stateMark.${subtask.state}`)}
        </span>
        <TrackerStatusIcon status={subtask.status} />
        <span aria-hidden className="flex min-w-0 flex-1 flex-col">
          <span
            title={subtask.title}
            className={cn(
              'truncate text-sm leading-5',
              closed ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {subtask.title}
          </span>
          <span className="truncate text-xs leading-4 text-muted-foreground @3xl:hidden">
            {narrowParts.map((part, index) => (
              <Fragment key={index}>
                {index > 0 && ' · '}
                {part}
              </Fragment>
            ))}
          </span>
        </span>
        <span className="hidden w-4 shrink-0 justify-center @3xl:flex">
          <TrackerPriorityIcon priority={subtask.priority} />
        </span>
        <span className="hidden w-18 shrink-0 @3xl:flex">
          {subtask.dueDate !== null && (
            <TrackerDueIcon dueDate={subtask.dueDate} overdue={overdue} />
          )}
        </span>
        <span className="hidden w-32 shrink-0 @3xl:flex">
          {subtask.state !== null && stateLabel !== null && (
            <ConversationStateLabel state={subtask.state} label={stateLabel} />
          )}
        </span>
      </ShellLink>
      {/* UXRD TX-08: an icon with a tooltip, always seen, below 1024 px; from 1024 px the text, on hover and focus. */}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              ref={buttonRef}
              variant="ghost"
              size="icon-sm"
              aria-label={delegateName}
              aria-busy={reading || undefined}
              onClick={() => void openDelegation()}
              className={cn(
                'shrink-0 lg:w-auto lg:px-2',
                !reading &&
                  'lg:opacity-0 lg:group-focus-within/row:opacity-100 lg:group-hover/row:opacity-100 pointer-coarse:opacity-100',
              )}
            />
          }
        >
          {reading ? (
            <LoaderCircle aria-hidden className="animate-spin" />
          ) : (
            <BotIcon aria-hidden className="lg:hidden" />
          )}
          <span className="hidden text-xs lg:inline">
            {t('subtasks.delegate')}
          </span>
        </TooltipTrigger>
        <TooltipContent className="lg:hidden">{delegateName}</TooltipContent>
      </Tooltip>
      {view !== null && (
        <DelegateDialog
          task={view}
          agents={agents}
          open
          onOpenChange={(open) => {
            if (open) return;
            setView(null);
            requestAnimationFrame(() => buttonRef.current?.focus());
          }}
          onDelegated={onChanged}
        />
      )}
    </li>
  );
}

/** TX-08 Loading: three subtask rows under the description's skeleton, inside its hidden column. */
export function SubtasksSkeleton() {
  return (
    <div className="mt-3 flex flex-col gap-2">
      <Skeleton className="h-4 w-24" />
      {['w-3/5', 'w-2/5', 'w-1/2'].map((width) => (
        <Skeleton key={width} className={cn('h-5', width)} />
      ))}
    </div>
  );
}
