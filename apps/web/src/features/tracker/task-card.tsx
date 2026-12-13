'use client';

import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TrackerTaskView } from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import type { TaskCardData } from '@/features/chat/feed/to-feed';
import { TabState } from '@/components/tab-state';
import { useResource, type Resource } from '@/hooks/use-resource';
import { isNotFound } from '@/lib/admin-errors';
import { trackerTaskPath } from '@/lib/shell-route';
import { trackerApi } from './tracker-api';
import { TaskBody, useLiveTask, type TaskHeaderParts } from './task-screen';

/** "Tasks" in the rail (task-tracker TT-01); the task caption in a conversation's header shows it too (TT-10). */
export const TRACKER_ICON = ListChecksIcon;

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
  return useResource(() => trackerApi.get(taskId), taskId, 'tracker');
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
 * FW-03 «no longer exists»; a failed re-read keeps the last task shown. The body is a size container, so the task stacks in one column in a narrow panel.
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
  const { resource, shown, agents } = useLiveTask(taskId, conversationId);
  return (
    <TabState
      resource={{ ...resource, data: resource.data ?? shown }}
      gone="task"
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
