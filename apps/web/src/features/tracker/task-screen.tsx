'use client';

import {
  useAppPlatform,
  isNotFound,
  focusShellTarget,
  PageContainer,
  PageHeader,
  ThreadNotice,
  TaskSkeleton,
  TaskBody,
  useLiveTask,
  type TaskHeaderParts,
} from '@overture-os/ui';
import { useEffect } from 'react';
import { useTranslations } from 'use-intl';
import { trackerPath, trackerTaskPath } from '@overture-os/client';
import { logger } from '@/lib/logger';

/**
 * The task screen `/tasks/<id>` (TT-05 – TT-09), the page frame of the task's body (tracker-chat KD-5): its header
 * goes to the shell's header and titles the window, focus lands on the title, and a deletion leads to the parent or
 * the list. Any 404 — a foreign, deleted or missing task — is TT-12, which names nothing of the task.
 */
export function TaskScreen({ id }: { id: string }) {
  const t = useTranslations('tracker');
  const { navigate } = useAppPlatform();
  const { resource, agents } = useLiveTask(id, null);

  if (isNotFound(resource.error))
    return <ThreadNotice variant="task-not-found" />;
  if (resource.status === 'error')
    return <ThreadNotice variant="task-load-error" onRetry={resource.reload} />;
  return (
    <PageContainer variant="wide">
      {resource.data === undefined ? (
        <TaskSkeleton />
      ) : (
        <TaskBody
          task={resource.data}
          agents={agents}
          onChanged={resource.reload}
          // TX-09, TX-10: a subtask's deletion leads to its parent, whose screen focuses its `h1`; a task's to "Tasks".
          onDeleted={(parentId) =>
            navigate(
              parentId === null ? trackerPath() : trackerTaskPath(parentId),
            )
          }
          header={(parts) => (
            <PageTaskHeader
              {...parts}
              parents={[{ title: t('list.title'), href: trackerPath() }]}
            />
          )}
        />
      )}
    </PageContainer>
  );
}

/** The page's header: the shell's `PageHeader`; once the task is on screen, focus lands on its title (UXRD). */
function PageTaskHeader({
  taskId,
  title,
  titleField,
  badge,
  actions,
  parents,
}: TaskHeaderParts & { parents: { title: string; href: string }[] }) {
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [taskId]);
  return (
    <PageHeader
      title={title}
      parents={parents}
      titleField={titleField}
      badge={badge}
    >
      {actions}
    </PageHeader>
  );
}
