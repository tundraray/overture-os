'use client';

import { MoreHorizontalIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError, startTimer, trackerApi } from '@overture-os/client';
import type { TrackerTaskView } from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { ConfirmDialog } from '../../confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { FormError } from '../../form-feedback';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { failedText } from '../../server-text';
import { useResource, type Resource } from '../../use-resource';

import { TaskConversations } from './task-conversations';
import { TrackerStatusLabel } from './tracker-status';

/**
 * The task as both frames show it: read on open, on the records of its own conversations and on any conversation's
 * state, row or deletion. `conversationId` — the conversation whose panel shows the task: its new records re-read it
 * too, so a change the chat made in words shows.
 */
export function useLiveTask(
  id: string,
  conversationId: string | null,
): Resource<TrackerTaskView> {
  const task = useResource(() => trackerApi.get(id), id, 'tracker');
  useReloadOnAnyChange(task.reload, [
    ...(task.data?.conversations.map(({ id: own }) => own) ?? []),
    ...(conversationId === null ? [] : [conversationId]),
  ]);
  return task;
}

/** What the task's body gives its frame's header. */
export type TaskHeaderParts = {
  taskId: string;
  title: string;
  badge: ReactNode;
  actions: ReactNode;
};

/**
 * The task's body, shared by the page and the panel tab: its instruction, its conversations and the deletion dialog.
 * The frame draws the header from `header` and decides where a deletion leads.
 */
export function TaskBody({
  task,
  onDeleted,
  header,
}: {
  task: TrackerTaskView;
  onDeleted: () => void;
  header: (parts: TaskHeaderParts) => ReactNode;
}) {
  const t = useTranslations('tracker.task');
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  const [deleting, setDeleting] = useState(false);

  async function remove(): Promise<void> {
    const durationMs = startTimer();
    const fields = () => ({ taskId: task.id, durationMs: durationMs() });
    try {
      await trackerApi.remove(task.id);
    } catch (cause) {
      logger.warn('tracker: delete refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      throw cause;
    }
    logger.info('tracker: task deleted', fields());
    toast.success(t('deleted'));
    onDeleted();
  }

  return (
    <>
      {header({
        taskId: task.id,
        title: task.title,
        badge: <TrackerStatusLabel status={task.status} />,
        actions: (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('actions')}
                />
              }
            >
              <MoreHorizontalIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              <DropdownMenuItem onClick={() => setDeleting(true)}>
                {t('delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      })}
      {task.description.trim() !== '' && (
        <p className="max-w-160 text-ui whitespace-pre-wrap wrap-break-word text-foreground">
          {task.description}
        </p>
      )}
      {task.conversations.length > 0 && (
        <TaskConversations conversations={task.conversations} />
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        body={t('deleteBody', { title: task.title })}
        confirmLabel={t('deleteConfirm')}
        onConfirm={remove}
        renderError={(cause) => (
          <FormError>{failedText(tErrors, 'delete', cause)}</FormError>
        )}
      />
    </>
  );
}
