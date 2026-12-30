'use client';

import { trackerTaskPath } from '@overture-os/contracts';
import { useTranslations } from 'use-intl';
import type { TrackerTaskView } from '@overture-os/contracts';
import { trackerApi, type TaskCardData } from '@overture-os/client';
import { useReadErrors } from '../../read-errors';
import { TabState } from '../../tab-state';
import { isNotFound } from '../../admin-errors';
import { useResource, type Resource } from '../../use-resource';
import { TaskBody, useLiveTask, type TaskHeaderParts } from './task-body';
import { ShellLink } from '../../shell-link';
import { TRACKER_ICON } from '../../tracker-icon';
import { CompactCard, type OpenCard } from '../chat/cards/compact-card';

/**
 * The card's result word (design-extras.md, «Карточка задачи»): a delegation names its agent, a comment says it went
 * to the agent; any other action is its own word.
 */
function actionWord(
  t: ReturnType<typeof useTranslations<'tracker'>>,
  { action, forwarded, agent }: TaskCardData,
): string {
  if (action === 'delegate')
    return agent == null
      ? t('chatCard.delegatedChat')
      : t('chatCard.delegatedTo', { name: agent });
  if (action === 'comment' && forwarded) return t('chatCard.forwarded');
  return t(`chatCard.${action}`);
}

/** One tracker task read on mount: the feed's task card and the Overview's «Task». */
export function useTrackerTask(taskId: string): Resource<TrackerTaskView> {
  return useResource(
    () => trackerApi.get(taskId),
    taskId,
    'tracker',
    useReadErrors(),
  );
}

/**
 * The card of a successful `manage_task` call (tracker-chat KD-4, AC-07.1 – AC-07.4): the task as it is now, read on
 * show, under it "action · status". A 404 reads as "Task deleted" with the title from the call — a deleted task's card
 * too; «Открыть» still opens the tab, which says the task is gone.
 */
export function TaskCard({
  data,
  onOpen,
}: {
  data: TaskCardData;
  onOpen: OpenCard;
}) {
  const { taskId, title } = data;
  const t = useTranslations('tracker');
  const read = useTrackerTask(taskId);
  const task = read.data ?? null;
  const deleted = read.status === 'error' && isNotFound(read.error);
  const name = deleted || task === null ? title : task.title;
  const line = deleted
    ? t('chatCard.deleted')
    : task === null
      ? null
      : `${actionWord(t, data)} · ${t(`status.${task.status}`)}`;
  return (
    <CompactCard
      Icon={TRACKER_ICON}
      name={name}
      line={line}
      state={deleted ? 'gone' : 'default'}
      onOpen={onOpen}
      openLabel={t('chatCard.openLabel', { name })}
    />
  );
}

/**
 * The tab frame of the task's body (tracker-chat KD-5): the title row stands inside the tab with the status,
 * «Delegate», the actions and a link to the task's page; nothing takes focus, a deletion closes the tab, and a 404 is
 * FW-03 «no longer exists». The body is a size container, so the task stacks in one column in a narrow panel.
 */
export function TaskTab({
  taskId,
  conversationId,
  onClose,
}: {
  taskId: string;
  conversationId: string | null;
  onClose: () => void;
}) {
  const { resource, agents } = useLiveTask(taskId, conversationId);
  return (
    <TabState
      resource={resource}
      gone="task"
      isNotFound={isNotFound}
      onClose={onClose}
    >
      {(task) => (
        <div className="@container flex flex-col gap-6">
          <TaskBody
            task={task}
            agents={agents}
            onChanged={resource.reload}
            onDeleted={onClose}
            header={(parts) => <TabTaskHeader {...parts} />}
          />
        </div>
      )}
    </TabState>
  );
}

function TabTaskHeader({
  taskId,
  title,
  titleField,
  badge,
  actions,
}: TaskHeaderParts) {
  const t = useTranslations('tracker');
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {titleField ?? (
        <h2 className="min-w-0 flex-1 truncate text-heading font-semibold">
          {title}
        </h2>
      )}
      {badge}
      {actions}
      <ShellLink
        href={trackerTaskPath(taskId)}
        className="text-muted-foreground hover:text-foreground shrink-0 text-ui underline underline-offset-2"
      >
        {t('tab.details')}
      </ShellLink>
    </div>
  );
}
