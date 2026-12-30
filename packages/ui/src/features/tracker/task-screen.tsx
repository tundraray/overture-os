'use client';

import { useTranslations } from 'use-intl';

import { TRACKER_PATH } from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { useAppPlatform } from '../../app-platform';
import { useFocusPageTitle } from '../../lib/shell/use-focus-page-title';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { PageContainer } from '../../page-container';
import { PageHeader } from '../../page-header';
import { Skeleton } from '../../skeleton';
import { ThreadNotice } from '../../thread-notice';

import { TaskBody, useLiveTask, type TaskHeaderParts } from './task-body';

/**
 * The task screen `/tasks/<id>`, the page frame of the task's body: its header goes to the shell's header and titles
 * the window, focus lands on the title, and a deletion leads to the list. Any 404 — a foreign, deleted or missing
 * task — is the not-found screen, which names nothing of the task.
 */
export function TaskScreen({ id }: { id: string }) {
  const { navigate } = useAppPlatform();
  const followUp = useFollowUp();
  const task = useLiveTask(id, null);

  if (isNotFound(task.error)) return <ThreadNotice variant="task-not-found" />;
  if (task.status === 'error')
    return <ThreadNotice variant="task-load-error" onRetry={task.reload} />;
  return (
    <PageContainer variant="wide">
      {task.data === undefined ? (
        <TaskSkeleton />
      ) : (
        <TaskBody
          task={task.data}
          onDeleted={() =>
            followUp(() => navigate(TRACKER_PATH, { replace: true }))
          }
          header={(parts) => <PageTaskHeader {...parts} />}
        />
      )}
    </PageContainer>
  );
}

/** The page's header: the shell's `PageHeader`; once the task is on screen, focus lands on its title. */
function PageTaskHeader({ taskId, title, badge, actions }: TaskHeaderParts) {
  const t = useTranslations('tracker.list');
  useFocusPageTitle(taskId);
  return (
    <PageHeader
      title={title}
      parents={[{ title: t('title'), href: TRACKER_PATH }]}
      badge={badge}
    >
      {actions}
    </PageHeader>
  );
}

/** Loading: the instruction and two conversations as skeletons. */
function TaskSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-3">
      <Skeleton aria-hidden className="h-4 w-4/5" />
      <Skeleton aria-hidden className="h-4 w-3/5" />
      <Skeleton aria-hidden className="mt-3 h-4 w-20" />
      <Skeleton aria-hidden className="h-4 w-2/5" />
      <Skeleton aria-hidden className="h-4 w-1/3" />
    </div>
  );
}
