import {
  TASK_ACCESS_DROPPED_LINE,
  TASK_DONE_LINE,
  type TaskCall,
} from '@overture-os/contracts';

import type { ToolCallOf } from './to-feed';

/** What a successful call of `manage_task` did to a task that still exists after it. */
export type TaskCardData = {
  taskId: string;
  /** The title at the moment of the call. */
  title: string;
  action: Exclude<TaskCall['action'], 'delete'>;
  /** The change took full access away. */
  accessDropped: boolean;
};

const TASK_LINE = /^Task (\S+): (.+)$/;
const SHOWN_ACTIONS = ['create', 'change', 'pause', 'resume'] as const;

/** The task card of a `manage_task` call; null for a deletion, a refusal and a call without a result, which stay rows. */
export function taskCardOf({ result }: ToolCallOf): TaskCardData | null {
  if (typeof result !== 'string') return null;

  const [taskText = '', doneText, accessText] = result.split('\n');
  const [, taskId, title] = TASK_LINE.exec(taskText) ?? [];
  const action = SHOWN_ACTIONS.find((key) => TASK_DONE_LINE[key] === doneText);
  if (taskId === undefined || title === undefined || action === undefined) {
    return null;
  }

  return {
    taskId,
    title,
    action,
    accessDropped: accessText === TASK_ACCESS_DROPPED_LINE,
  };
}
