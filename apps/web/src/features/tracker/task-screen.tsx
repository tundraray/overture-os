'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { MoreHorizontalIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  type ChipRecord,
  type TrackerTaskPatchBody,
  type TrackerTaskPriority,
  type TrackerTaskStatus,
  type TrackerTaskView,
} from '@overture-os/contracts';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useChatAgents } from '@/features/chat/thread/composer-actions';
import { PageHeader } from '@/components/page-header';
import { useShellServices } from '@/features/shell/shell-actions';
import { ThreadNotice } from '@/components/thread-notice';
import { ThreadTitleField } from '@/features/shell/thread-title-field';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useResource } from '@/hooks/use-resource';
import { formatDay } from '@/i18n/formats';
import { isNotFound } from '@/lib/admin-errors';
import { describeApiError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { trackerPath, trackerTaskPath } from '@/lib/shell-route';
import { startTimer } from '@/lib/timer';
import { trackerApi } from '@/features/tracker/tracker-api';
import { describeTrackerError } from '@/features/tracker/tracker-errors';
import { DelegateDialog } from './delegate-dialog';
import {
  currentEdit,
  finishEdit,
  startEdit,
  type PendingEdit,
  type PendingFields,
} from './pending-edit';
import { TaskProperties, type EditedField } from './task-properties';
import { Description } from './task-description';
import {
  CONVERSATIONS_PLACE,
  DESCRIPTION_PLACE,
  FEED_PLACE,
  PROPERTIES_PLACE,
  TASK_GRID,
  TaskSkeleton,
} from './task-layout';
import { TaskConversations } from './task-conversations';
import { TaskFeed } from './task-feed';
import { TaskSubtasks } from './task-subtasks';
import { TrackerStatusSelect } from './tracker-status';
import { PageContainer } from '@/components/page-container';

/** Re-reads by live changes no more often than once a second, like the schedules' pages. */
const REREAD_INTERVAL_MS = 1000;
/** How much of an agent's comment the announcement reads (MC-8). */
const ANNOUNCED_TEXT_LENGTH = 120;

/**
 * The task as both frames show it (tracker-chat KD-5): read on open, after every own change and on the changes of
 * its own conversations — the root's records, their state, row and deletion — and on every reconnect (KD-2, Flow 5),
 * so an agent's report shows while it is open. `conversationId` — the conversation whose panel shows the task: its new
 * records re-read it too, so a change the chat made in words shows. A failed re-read keeps the last task (`shown`);
 * the read logs it.
 */
export function useLiveTask(id: string, conversationId: string | null) {
  const { libraryIndex } = useShellServices();
  const resource = useResource(() => trackerApi.get(id), id, 'tracker');
  const [shown, setShown] = useState<TrackerTaskView | undefined>(undefined);
  if (resource.data !== undefined && resource.data !== shown)
    setShown(resource.data);
  const agents = useChatAgents().map((agent) => agent.chip);

  // The agents' icons in the feed and the conversations read the library list, as a conversation does on entering.
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);
  useReloadOnOwnConversations(shown, conversationId, resource.reload);
  useAnnounceAgentComments(shown);
  return { resource, shown, agents };
}

/**
 * The task screen `/tasks/<id>` (TT-05 – TT-09), the page frame of the task's body (tracker-chat KD-5): its header
 * goes to the shell's header and titles the window, focus lands on the title, and a deletion leads to the parent or
 * the list. Any 404 — a foreign, deleted or missing task — is TT-12, which names nothing of the task.
 */
export function TaskScreen({ id }: { id: string }) {
  const t = useTranslations('tracker');
  const router = useRouter();
  const { resource, shown, agents } = useLiveTask(id, null);

  if (isNotFound(resource.error))
    return <ThreadNotice variant="task-not-found" />;
  if (shown === undefined && resource.status === 'error')
    return <ThreadNotice variant="task-load-error" onRetry={resource.reload} />;
  return (
    <PageContainer variant="wide">
      {shown === undefined ? (
        <TaskSkeleton />
      ) : (
        <TaskBody
          task={shown}
          agents={agents}
          onChanged={resource.reload}
          // TX-09, TX-10: a subtask's deletion leads to its parent, whose screen focuses its `h1`; a task's to "Tasks".
          onDeleted={(parentId) =>
            router.push(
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
    focusShellTarget('page-title');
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

/** KD-2: the own conversations' `entries` of their root, `state`, `summary`, `deleted`, and `ready`, coalesced. */
function useReloadOnOwnConversations(
  task: TrackerTaskView | undefined,
  conversationId: string | null,
  reload: () => void,
): void {
  const { live } = useShellServices();
  const reloadRef = useRef(reload);
  useLayoutEffect(() => {
    reloadRef.current = reload;
  });
  const conversationIds = [
    ...(task?.conversations.map((conversation) => conversation.id) ?? []),
    ...(conversationId === null ? [] : [conversationId]),
  ].join(' ');
  useEffect(() => {
    // `reload` only starts reads; it never rejects, so the runner never hands a rejection on.
    const runner = createCoalescedRunner(
      async () => {
        reloadRef.current();
      },
      { minIntervalMs: REREAD_INTERVAL_MS },
    );
    const request = (): void => {
      void runner.request();
    };
    const ids = conversationIds === '' ? [] : conversationIds.split(' ');
    // The root agent's id is the conversation's: `agentId` leaves out the records of its subagents.
    const unsubscribers = [
      ...ids.map((threadId) =>
        live.onChange(
          {
            kinds: ['entries', 'state', 'summary', 'deleted'],
            threadId,
            agentId: threadId,
          },
          request,
        ),
      ),
      live.onReady(request),
    ];
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      runner.cancel();
    };
  }, [live, conversationIds]);
}

/** MC-8: a new agent comment, found by its id against the previous read; the first read announces nothing. */
function useAnnounceAgentComments(task: TrackerTaskView | undefined): void {
  const { announcer } = useShellServices();
  const tAgent = useTranslations('common.agentField');
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (task === undefined) return;
    const comments = task.feed.flatMap((item) =>
      item.kind === 'comment' && item.author === 'agent' ? [item] : [],
    );
    const previous = known.current;
    known.current = new Set(comments.map((comment) => comment.id));
    if (previous === null) return;
    for (const comment of comments) {
      if (previous.has(comment.id)) continue;
      const agent = task.conversations.find(
        (conversation) => conversation.id === comment.conversationId,
      )?.agent;
      announcer.getState().announce('tracker.feed.agentComment', {
        agent: agent?.name ?? tAgent('chatAgent'),
        text: comment.text.slice(0, ANNOUNCED_TEXT_LENGTH),
      });
    }
  }, [task, announcer, tAgent]);
}

/** What the task's body gives its frame's header (tracker-chat KD-5): the title, its rename field, status, actions. */
export type TaskHeaderParts = {
  taskId: string;
  title: string;
  /** Stands in the title's place while renaming. */
  titleField: ReactNode | undefined;
  badge: ReactNode;
  actions: ReactNode;
};

/**
 * The task's body, shared by the page and the panel tab (tracker-chat KD-5): properties, description, subtasks, the
 * task's conversations, its feed and the delegation and deletion dialogs. The frame draws the header from `header`
 * and decides where a deletion leads (`onDeleted`, with the parent's id).
 */
export function TaskBody({
  task,
  agents,
  onChanged,
  onDeleted,
  header,
}: {
  task: TrackerTaskView;
  agents: readonly ChipRecord[];
  onChanged: () => void;
  onDeleted: (parentId: string | null) => void;
  header: (parts: TaskHeaderParts) => ReactNode;
}) {
  const t = useTranslations('tracker');
  const tErrors = useTranslations('errors');
  const { announcer } = useShellServices();
  const format = useFormatter();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [pending, setPending] = useState<PendingEdit | null>(null);
  const taskId = task.id;
  const parentId = task.parent?.id ?? null;
  const current = currentEdit(pending, task);
  const shown: TrackerTaskView =
    current === null ? task : { ...task, ...current.fields };
  const saving = new Set<EditedField>(current?.saving);

  async function patch(
    body: TrackerTaskPatchBody,
    where: 'status' | 'save',
  ): Promise<boolean> {
    const durationMs = startTimer();
    const fields = () => ({
      taskId,
      parentId,
      fields: Object.keys(body),
      durationMs: durationMs(),
    });
    try {
      await trackerApi.update(taskId, body);
      logger.info('tracker: task saved', fields());
      return true;
    } catch (cause) {
      logger.warn('tracker: save refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      toast.error(describeTrackerError(tErrors, cause, { where }).text);
      return false;
    } finally {
      onChanged();
    }
  }

  /** Puts `fields` on the screen at once and saves them; a refusal takes back only these fields. */
  async function edit(
    fields: PendingFields,
    where: 'status' | 'save',
  ): Promise<boolean> {
    setPending((previous) => startEdit(previous, task, fields));
    const saved = await patch(fields, where);
    setPending((previous) => finishEdit(previous, fields, saved));
    return saved;
  }

  async function changeStatus(status: TrackerTaskStatus): Promise<void> {
    if (await edit({ status }, 'status'))
      announcer.getState().announce('tracker.task.statusAnnounced', {
        status: t(`status.${status}`),
      });
  }

  const announce = announcer.getState().announce;

  function changePriority(priority: TrackerTaskPriority): void {
    announce('tracker.properties.priorityAnnounced', {
      priority: { message: `tracker.priority.${priority}` },
    });
    void edit({ priority }, 'save');
  }

  function changeDueDate(dueDate: string | null): void {
    if (dueDate === null) announce('tracker.properties.dueCleared');
    else
      announce('tracker.properties.dueAnnounced', {
        date: formatDay(format, dueDate),
      });
    void edit({ dueDate }, 'save');
  }

  function addLabel(label: string): Promise<boolean> {
    announce('tracker.properties.labelAdded', { label });
    return edit({ labels: [...shown.labels, label] }, 'save');
  }

  function removeLabel(label: string): void {
    announce('tracker.properties.labelRemoved', { label });
    void edit(
      { labels: shown.labels.filter((other) => other !== label) },
      'save',
    );
  }

  async function rename(title: string): Promise<void> {
    setRenaming(false);
    menuRef.current?.focus();
    await patch({ title }, 'save');
  }

  /** The frame decides where a deletion leads (`onDeleted`). */
  async function remove(): Promise<void> {
    const durationMs = startTimer();
    const fields = () => ({ taskId, parentId, durationMs: durationMs() });
    try {
      await trackerApi.remove(taskId);
    } catch (cause) {
      logger.warn('tracker: delete refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      throw cause;
    }
    logger.info('tracker: task deleted', fields());
    toast.success(t('task.deleted'));
    onDeleted(parentId);
  }

  return (
    <>
      {header({
        taskId,
        title: task.title,
        titleField: renaming ? (
          <div className="min-w-16 flex-1">
            <ThreadTitleField
              label={t('task.titleLabel')}
              initialTitle={task.title}
              onSave={(title) => void rename(title)}
              onCancel={() => {
                setRenaming(false);
                menuRef.current?.focus();
              }}
            />
          </div>
        ) : undefined,
        badge: (
          <TrackerStatusSelect
            status={shown.status}
            saving={saving.has('status')}
            onSelect={(status) => void changeStatus(status)}
          />
        ),
        actions: (
          <>
            <Button
              size="sm"
              className="flex-1 md:flex-none"
              onClick={() => setDelegating(true)}
            >
              {t('task.delegate')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                ref={menuRef}
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('task.actions')}
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-40">
                <DropdownMenuItem onClick={() => setRenaming(true)}>
                  {t('task.rename')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setDeleting(true)}>
                  {t('task.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ),
      })}
      <div className={TASK_GRID}>
        <div className={PROPERTIES_PLACE}>
          <TaskProperties
            task={shown}
            saving={saving}
            savedLabels={task.labels}
            onPriority={changePriority}
            onDueDate={changeDueDate}
            onAddLabel={addLabel}
            onRemoveLabel={removeLabel}
          />
        </div>
        <div className={cn('flex flex-col gap-6', DESCRIPTION_PLACE)}>
          <Description
            description={task.description}
            onSave={(description) => patch({ description }, 'save')}
          />
          {task.parent === null && (
            <TaskSubtasks task={task} agents={agents} onChanged={onChanged} />
          )}
        </div>
        <aside className={CONVERSATIONS_PLACE}>
          <TaskConversations
            conversations={task.conversations}
            agents={agents}
          />
        </aside>
        <div className={FEED_PLACE}>
          <TaskFeed task={task} agents={agents} onChanged={onChanged} />
        </div>
      </div>
      <DelegateDialog
        task={task}
        agents={agents}
        open={delegating}
        onOpenChange={setDelegating}
        onDelegated={onChanged}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('task.deleteTitle')}
        body={t('task.deleteBody', {
          title: task.title,
          count: task.subtasks.length,
        })}
        confirmLabel={t('task.deleteConfirm')}
        onConfirm={remove}
        refusalText={(cause) =>
          describeTrackerError(tErrors, cause, { where: 'delete' }).text
        }
      />
    </>
  );
}
