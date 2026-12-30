'use client';

import { useTranslations } from 'use-intl';

import { trackerTaskPath } from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { ShellLink } from '../../shell-link';
import { TabState } from '../../tab-state';

import { TaskBody, useLiveTask, type TaskHeaderParts } from './task-body';

/**
 * The tab frame of the task's body: the title row stands inside the tab with the status, the actions and a
 * link to the task's page; nothing takes focus, a deletion closes the tab, and a 404 reads «no longer exists».
 */
export function TaskTab({
  taskId,
  onClose,
}: {
  taskId: string;
  onClose: () => void;
}) {
  const resource = useLiveTask(taskId);
  return (
    <TabState
      resource={resource}
      gone="task"
      isNotFound={isNotFound}
      onClose={onClose}
    >
      {(task) => (
        <div className="flex flex-col gap-6">
          <TaskBody
            task={task}
            onDeleted={onClose}
            header={(parts) => <TabTaskHeader {...parts} />}
          />
        </div>
      )}
    </TabState>
  );
}

function TabTaskHeader({ taskId, title, badge, actions }: TaskHeaderParts) {
  const t = useTranslations('tracker');
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="min-w-0 flex-1 truncate text-heading font-semibold">
        {title}
      </h2>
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
