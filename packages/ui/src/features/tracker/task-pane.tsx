'use client';

import { MoreHorizontalIcon, PencilIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { toast } from 'sonner';
import { useFormatter, useTranslations } from 'use-intl';

import { describeApiError, startTimer, trackerApi } from '@overture-os/client';
import type {
  TrackerTaskPatchBody,
  TrackerTaskView,
} from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { RECORD_KIND_ICON } from '../../composer-records';
import { ConfirmDialog } from '../../confirm-dialog';
import { RecordAvatar } from '../../data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { shellTargetElement } from '../../focus';
import { FormError } from '../../form-feedback';
import { formatComingTime, formatDay } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { failedText } from '../../server-text';
import { TabReloadError } from '../../tab-state';
import { ThreadTitleField } from '../../thread-title-field';
import { useResource, type Resource } from '../../use-resource';

import { LastRun } from './last-run';
import { PreviousRuns } from './previous-runs';
import { repeatsText } from './rule-text';
import { TaskDialog } from './task-dialog';
import { zoneLabel } from './time-rule-field';
import { TaskStateLabel } from './tracker-status';
import { useNextRunText } from './use-next-run-text';

/** The task as the screen and the panel tab show it: read on open, on a change of the tasks and of any conversation. */
export function useLiveTask(id: string): Resource<TrackerTaskView> {
  const task = useResource(() => trackerApi.get(id), id, 'tracker');
  useReloadOnAnyChange(task.reload);
  return task;
}

/** The open task: its time and actions, the last run with the answer and the runs before it. */
export function TaskPane({
  task,
  stale,
  onChanged,
  onDeleted,
  titleRef,
  before,
  after,
}: {
  task: TrackerTaskView;
  /** Reading the task again failed: `task` is what was read before. */
  stale: boolean;
  /** Reads the task again after a change. */
  onChanged: () => void;
  onDeleted: () => void;
  titleRef?: Ref<HTMLHeadingElement>;
  /** The buttons at the start and the end of the header. */
  before?: ReactNode;
  after?: ReactNode;
}) {
  const t = useTranslations('tracker.task');
  const tRun = useTranslations('tracker.run');
  const titleId = useId();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState(false);
  const change = useTaskChange(task.id, onChanged);
  useAnnounceAnswer(task);

  const closeField = (): void => {
    setRenaming(false);
    menuRef.current?.focus();
  };
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-6">
      {stale && <TabReloadError text={t('loadFailed')} onRetry={onChanged} />}
      <div className="flex flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          {before}
          <RecordAvatar Icon={RECORD_KIND_ICON[task.agent?.kind ?? 'agent']} />
          <h2
            ref={titleRef}
            id={titleId}
            tabIndex={-1}
            hidden={renaming}
            title={task.title}
            className="min-w-0 flex-1 truncate text-heading font-semibold outline-none"
          >
            {task.title}
          </h2>
          {renaming && (
            <div className="min-w-0 flex-1">
              <ThreadTitleField
                label={t('nameLabel')}
                initialTitle={task.title}
                requiredText={t('nameRequired')}
                onSave={(title) => {
                  closeField();
                  void change({ title });
                }}
                onCancel={closeField}
              />
            </div>
          )}
          <TaskMenu
            task={task}
            menuRef={menuRef}
            change={change}
            onRename={() => setRenaming(true)}
            onDeleted={onDeleted}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('edit')}
            onClick={() => setEditing(true)}
          >
            <PencilIcon aria-hidden />
          </Button>
          {after}
        </div>
        <TaskTime task={task} />
      </div>
      {task.lastRun === null ? (
        <p className="text-ui text-muted-foreground">{tRun('none')}</p>
      ) : (
        <>
          <LastRun
            run={task.lastRun}
            waiting={task.state === 'waiting_for_you'}
          />
          {/* A task without a time ran once, at its creation. */}
          {task.when !== null && (
            <PreviousRuns taskId={task.id} lastRunId={task.lastRun.id} />
          )}
        </>
      )}
      <TaskDialog
        task={task}
        open={editing}
        onOpenChange={setEditing}
        onSaved={onChanged}
      />
    </section>
  );
}

type ChangeTask = (
  patch: TrackerTaskPatchBody,
) => Promise<TrackerTaskView | null>;

/** Sends a change of the task and reads it again; a refusal is a notice, and the answer is then `null`. */
function useTaskChange(taskId: string, onChanged: () => void): ChangeTask {
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  return async (patch) => {
    const durationMs = startTimer();
    const fields = () => ({
      taskId,
      changed: Object.keys(patch),
      durationMs: durationMs(),
    });
    try {
      const changed = await trackerApi.change(taskId, patch);
      logger.info('tracker: task changed', fields());
      onChanged();
      return changed;
    } catch (cause) {
      logger.warn('tracker: change refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      // A deleted task is read again: its place says that it is gone.
      if (isNotFound(cause)) onChanged();
      else toast.error(failedText(tErrors, 'save', cause));
      return null;
    }
  };
}

/** Politely says that the agent answered while the task is open. */
function useAnnounceAnswer({ lastRun }: TrackerTaskView): void {
  const { announcer } = useShellServices();
  const answeredRun =
    lastRun !== null && lastRun.answer !== null ? lastRun.id : null;
  const known = useRef(answeredRun);
  useEffect(() => {
    if (known.current === answeredRun) return;
    known.current = answeredRun;
    if (answeredRun !== null)
      announcer.getState().announce('tracker.run.answered');
  }, [answeredRun, announcer]);
}

/** «⋯»: "Pause" while a run is ahead or "Resume" of a paused task, "Rename" and "Delete" with its confirmation. */
function TaskMenu({
  task,
  menuRef,
  change,
  onRename,
  onDeleted,
}: {
  task: TrackerTaskView;
  menuRef: Ref<HTMLButtonElement>;
  change: ChangeTask;
  onRename: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('tracker.task');
  const tFormats = useTranslations('formats');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const logger = useLogger();
  const followUp = useFollowUp();
  const [deleting, setDeleting] = useState(false);

  async function pause(): Promise<void> {
    if ((await change({ paused: true })) !== null) toast.success(t('paused'));
  }

  async function resume(): Promise<void> {
    const resumed = await change({ paused: false });
    if (resumed === null) return;
    if (resumed.nextRunAt === null) toast.warning(t('timePassed'));
    else
      toast.success(
        t('resumed', {
          when: formatComingTime(format, tFormats, resumed.nextRunAt),
        }),
      );
  }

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
    followUp(onDeleted);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={menuRef}
          render={
            <Button variant="ghost" size="icon-sm" aria-label={t('actions')} />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-40">
          {task.paused && (
            <DropdownMenuItem onClick={() => void resume()}>
              {t('resume')}
            </DropdownMenuItem>
          )}
          {task.nextRunAt !== null && (
            <DropdownMenuItem onClick={() => void pause()}>
              {t('pause')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={onRename}>{t('rename')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => setDeleting(true)}>
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        body={t('deleteBody', { title: task.title })}
        confirmLabel={t('deleteConfirm')}
        onConfirm={remove}
        focusAfterConfirm={() => shellTargetElement('page-title')}
        renderError={(cause) => (
          <FormError>{failedText(tErrors, 'delete', cause)}</FormError>
        )}
      />
    </>
  );
}

/** How the task repeats with its next run or state, then only what differs from a plain task. */
function TaskTime({ task }: { task: TrackerTaskView }) {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const { when, agent, conversation } = task;
  const next = useNextRunText()(task);
  const repeats = repeatsText(t, when);
  const chosenChat =
    conversation === null || conversation.own ? null : conversation;
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const unusual = [
    agent?.name,
    when !== null && when.timeZone !== browserZone && zoneLabel(when.timeZone),
    when !== null &&
      when.endDate !== null &&
      t('task.until', { day: formatDay(format, when.endDate) }),
    chosenChat?.deleted === false &&
      t('task.inChat', {
        title: chosenChat.title.trim() || tThread('untitled'),
      }),
    task.access === 'full' && t('task.fullAccess'),
  ].filter((part) => typeof part === 'string');
  return (
    <div className="flex flex-col gap-1 text-caption wrap-break-word text-muted-foreground tabular-nums">
      <p>
        {next === null ? (
          <>
            {repeats} · <TaskStateLabel state={task.state} />
          </>
        ) : (
          t('task.next', { repeats, when: next })
        )}
      </p>
      {unusual.length > 0 && <p>{unusual.join(' · ')}</p>}
      {task.paused && chosenChat?.deleted === true && (
        <p className="text-foreground">{t('task.chatDeleted')}</p>
      )}
    </div>
  );
}
