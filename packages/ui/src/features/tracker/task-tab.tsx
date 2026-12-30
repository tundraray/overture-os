'use client';

import { isNotFound } from '../../admin-errors';
import { TabState } from '../../tab-state';

import { TaskPane, useLiveTask } from './task-pane';

/** The open task in a tab of the panel: it takes no focus, a deletion closes the tab, and a 404 reads "Task deleted". */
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
        <TaskPane
          task={task}
          stale={resource.error !== undefined}
          onChanged={resource.reload}
          onDeleted={onClose}
        />
      )}
    </TabState>
  );
}
