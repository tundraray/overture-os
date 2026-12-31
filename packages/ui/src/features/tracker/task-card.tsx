'use client';

import { ClockIcon, PauseIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';

import type { TaskCardData } from '@overture-os/client';
import type { TrackerTaskView, TrackerWhen } from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { formatComingTime, formatDay } from '../../formats';
import { TRACKER_ICON } from '../../tracker-icon';
import { useNow } from '../../use-now';
import { CompactCard, type OpenCard } from '../chat/cards/compact-card';

import { ruleText } from './rule-text';
import { useLiveTask } from './task-pane';
import { otherZoneLabel } from './time-rule-field';

/**
 * The card of a task the agent created, changed, paused or resumed: what the call did, then the task as it is now.
 * Until the task is read, and when reading it fails, the card holds what the call says; a deleted task reads so.
 */
export function TaskCard({
  data,
  onOpen,
}: {
  data: TaskCardData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('tracker');
  const { data: task, error } = useLiveTask(data.taskId);
  if (task === undefined && isNotFound(error)) {
    return (
      <CompactCard
        Icon={TRACKER_ICON}
        name={data.title}
        line={t('task.deleted')}
        state="gone"
        onOpen={onOpen}
      />
    );
  }

  // The user may have given full access back since the call.
  const readOnlyNow = data.accessDropped && task?.access !== 'full';

  const line = [
    readOnlyNow ? t('card.readOnly') : t(`card.${data.action}`),
    task !== undefined && !timeTells(task) && t(`state.${task.state}`),
  ]
    .filter((part) => part !== false)
    .join(' · ');

  return (
    <CompactCard
      Icon={TRACKER_ICON}
      name={task?.title ?? data.title}
      line={line}
      wrapLine={readOnlyNow}
      state={task?.state === 'in_progress' ? 'working' : 'default'}
      onOpen={onOpen}
    >
      {task !== undefined && task.when !== null && (
        <TaskTimeRow task={task} when={task.when} />
      )}
    </CompactCard>
  );
}

/** The time row already says these states. */
const timeTells = ({ state }: TrackerTaskView): boolean =>
  state === 'scheduled' || state === 'paused';

/** The next run or the pause, the whole rule and its zone if it is not the browser's; a narrow screen wraps the row, so the zone stays in sight. */
function TaskTimeRow({
  task: { nextRunAt, paused },
  when,
}: {
  task: TrackerTaskView;
  when: TrackerWhen;
}) {
  const t = useTranslations('tracker');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const now = useNow();

  const text = [
    paused && t('state.paused'),
    nextRunAt !== null && formatComingTime(format, tFormats, nextRunAt, now),
    ruleText(t, when),
    when.endDate !== null &&
      t('task.until', { day: formatDay(format, when.endDate) }),
    otherZoneLabel(when.timeZone),
  ]
    .filter((part) => part !== false)
    .join(' · ');

  const Icon = paused ? PauseIcon : ClockIcon;
  return (
    <p
      title={text}
      className="text-muted-foreground flex min-w-0 items-start gap-1 ps-6 text-caption tabular-nums"
    >
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 truncate first-letter:uppercase max-sm:wrap-break-word max-sm:whitespace-normal">
        {text}
      </span>
    </p>
  );
}
