'use client';

import { MoreHorizontalIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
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
import { DocumentMarkdown } from '../chat/content/document-markdown';

import { TaskStateLabel } from './tracker-status';

/** The task as both frames show it: read on open, on a change of the user's tasks and on any conversation's change. */
export function useLiveTask(id: string): Resource<TrackerTaskView> {
  const task = useResource(() => trackerApi.get(id), id, 'tracker');
  useReloadOnAnyChange(task.reload);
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
 * The task's body, shared by the page and the panel tab: its instruction, the last answer and the deletion dialog.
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
  const answerId = useId();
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
        badge: <TaskStateLabel state={task.state} />,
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
      <p className="max-w-160 text-ui whitespace-pre-wrap wrap-break-word text-foreground">
        {task.instruction}
      </p>
      {task.lastRun?.answer != null && (
        <section aria-labelledby={answerId} className="flex flex-col gap-2">
          <h2 id={answerId} className="text-ui font-medium">
            {t('lastAnswer')}
          </h2>
          <DocumentMarkdown text={task.lastRun.answer.text} />
        </section>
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
