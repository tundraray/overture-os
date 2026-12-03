'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import { MoreHorizontalIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  TRACKER_DESCRIPTION_MAX_LENGTH,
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
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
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
  TaskProperties,
  TaskPropertiesSkeleton,
  type EditedField,
} from './task-properties';
import { TaskConversations } from './task-conversations';
import { TaskFeed } from './task-feed';
import { SubtasksSkeleton, TaskSubtasks } from './task-subtasks';
import { TrackerStatusSelect } from './tracker-status';
import { PageContainer } from '@/components/page-container';

/** Re-reads by live changes no more often than once a second, like the schedules' pages. */
const REREAD_INTERVAL_MS = 1000;
/** How much of an agent's comment the announcement reads (MC-8). */
const ANNOUNCED_TEXT_LENGTH = 120;

/**
 * The task screen `/tasks/<id>` (TT-05 – TT-09): read on open, after every own change and on the changes of its own
 * conversations — the root's records, their state, row and deletion — and on every reconnect (KD-2, Flow 5), so an
 * agent's report shows while the screen is open. A failed re-read keeps the last task on screen; the read logs it.
 * Any 404 — a foreign, deleted or missing task — is TT-12, which names nothing of the task.
 */
export function TaskScreen({ id }: { id: string }) {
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
  useReloadOnOwnConversations(shown, resource.reload);
  useAnnounceAgentComments(shown);

  if (isNotFound(resource.error))
    return <ThreadNotice variant="task-not-found" />;
  if (shown === undefined && resource.status === 'error')
    return <ThreadNotice variant="task-load-error" onRetry={resource.reload} />;
  return (
    <PageContainer variant="wide">
      {shown === undefined ? (
        <TaskSkeleton />
      ) : (
        <TaskPage task={shown} agents={agents} onChanged={resource.reload} />
      )}
    </PageContainer>
  );
}

/**
 * The task's two columns in the wide column (page-container, Variants): the main one gives way, the side one keeps
 * 288 px; they stack once the column is narrower than 768 px. The markup — and so Tab — goes properties,
 * description, subtasks, conversations, feed at every width (tracker-extras KD-6); in two columns the properties
 * stand on the right above the conversations.
 */
const TASK_GRID =
  'grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_18rem] @3xl:grid-rows-[auto_1fr]';
const PROPERTIES_PLACE = '@3xl:col-start-2 @3xl:row-start-1';
const DESCRIPTION_PLACE = '@3xl:col-start-1 @3xl:row-start-1';
const CONVERSATIONS_PLACE =
  '@3xl:sticky @3xl:top-2 @3xl:col-start-2 @3xl:row-start-2 @3xl:self-start';
const FEED_PLACE = '@3xl:col-start-1 @3xl:row-start-2';

/** The fields a choice changes before the server answers (tracker-extras KD-5). */
type PendingFields = Partial<Pick<TrackerTaskView, EditedField>>;
const EDITED_FIELDS: readonly EditedField[] = [
  'status',
  'priority',
  'dueDate',
  'labels',
];

/**
 * The pending edit: the fields chosen over the task read `over`, and those whose save still runs. It stands on the
 * screen until the next read replaces `over`, so a refusal brings the saved values back with that read.
 */
type PendingEdit = {
  fields: PendingFields;
  saving: readonly EditedField[];
  over: TrackerTaskView;
};

/** KD-2: the own conversations' `entries` of their root, `state`, `summary`, `deleted`, and `ready`, coalesced. */
function useReloadOnOwnConversations(
  task: TrackerTaskView | undefined,
  reload: () => void,
): void {
  const { live } = useShellServices();
  const reloadRef = useRef(reload);
  useLayoutEffect(() => {
    reloadRef.current = reload;
  });
  const conversationIds =
    task?.conversations.map((conversation) => conversation.id).join(' ') ?? '';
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

function TaskPage({
  task,
  agents,
  onChanged,
}: {
  task: TrackerTaskView;
  agents: readonly ChipRecord[];
  onChanged: () => void;
}) {
  const t = useTranslations('tracker');
  const tErrors = useTranslations('errors');
  const { announcer } = useShellServices();
  const format = useFormatter();
  const router = useRouter();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [pending, setPending] = useState<PendingEdit | null>(null);
  const taskId = task.id;
  const parentId = task.parent?.id ?? null;
  const current = pending !== null && pending.over === task ? pending : null;
  const shown: TrackerTaskView =
    current === null ? task : { ...task, ...current.fields };
  const saving = new Set<EditedField>(current?.saving);

  // UXRD, focus order: once the task is on screen, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title');
  }, [taskId]);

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

  /** Puts `fields` on the screen at once and saves them; a refusal drops the pending edit. */
  async function edit(
    fields: PendingFields,
    where: 'status' | 'save',
  ): Promise<boolean> {
    const keys = EDITED_FIELDS.filter((key) => fields[key] !== undefined);
    setPending((previous) => {
      const base = previous?.over === task ? previous : null;
      return {
        fields: { ...base?.fields, ...fields },
        saving: [...(base?.saving ?? []), ...keys],
        over: task,
      };
    });
    const saved = await patch(fields, where);
    if (saved)
      setPending(
        (previous) =>
          previous && {
            ...previous,
            saving: previous.saving.filter((key) => !keys.includes(key)),
          },
      );
    else setPending(null);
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

  /** TX-09, TX-10: a subtask's deletion leads to its parent, whose screen focuses its `h1`; a task's to "Tasks". */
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
    router.push(parentId === null ? trackerPath() : trackerTaskPath(parentId));
  }

  return (
    <>
      <PageHeader
        title={task.title}
        parents={[{ title: t('list.title'), href: trackerPath() }]}
        titleField={
          renaming ? (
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
          ) : undefined
        }
        badge={
          <TrackerStatusSelect
            status={shown.status}
            saving={saving.has('status')}
            onSelect={(status) => void changeStatus(status)}
          />
        }
      >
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
      </PageHeader>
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

/**
 * TT-06: "Description" and "Edit"; the text as written, or "Add description". The editor saves on "Save",
 * Ctrl+Enter or ⌘+Enter and cancels on Esc; a refusal keeps it open with the text. Focus goes back to the button.
 */
function Description({
  description,
  onSave,
}: {
  description: string;
  onSave: (description: string) => Promise<boolean>;
}) {
  const t = useTranslations('tracker.task');
  const tCommon = useTranslations('common');
  const headingId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const empty = description.trim() === '';

  const close = (): void => {
    setDraft(null);
    requestAnimationFrame(() => buttonRef.current?.focus());
  };

  async function save(): Promise<void> {
    if (draft === null || saving) return;
    setSaving(true);
    const saved = await onSave(draft);
    setSaving(false);
    if (saved) close();
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      {/* One 32 px heading row with or without "Edit", as tall as the side column's heading row. */}
      <div className="flex min-h-8 items-center gap-2">
        <h2 id={headingId} className="text-sm leading-5 font-medium">
          {t('description')}
        </h2>
        {draft === null && !empty && (
          <Button
            ref={buttonRef}
            variant="ghost"
            size="sm"
            onClick={() => setDraft(description)}
          >
            {t('edit')}
          </Button>
        )}
      </div>
      {draft !== null ? (
        <div className="flex max-w-160 flex-col gap-2">
          <Textarea
            aria-labelledby={headingId}
            autoFocus
            maxLength={TRACKER_DESCRIPTION_MAX_LENGTH}
            value={draft}
            readOnly={saving}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-96 min-h-24 text-sm leading-5"
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={saving} onClick={() => void save()}>
              {t('save')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={close}
            >
              {tCommon('cancel')}
            </Button>
          </div>
        </div>
      ) : empty ? (
        <div>
          <Button
            ref={buttonRef}
            variant="ghost"
            size="sm"
            onClick={() => setDraft('')}
          >
            {t('addDescription')}
          </Button>
        </div>
      ) : (
        <p className="max-w-160 text-sm leading-5 whitespace-pre-wrap wrap-break-word text-foreground">
          {description}
        </p>
      )}
    </section>
  );
}

/**
 * TT-05 – TT-08, TX-07, TX-08 Loading: the properties, the description, three subtask rows, the feed and the
 * conversations as skeletons.
 */
function TaskSkeleton() {
  return (
    <div aria-busy className={TASK_GRID}>
      <div className={PROPERTIES_PLACE}>
        <TaskPropertiesSkeleton />
      </div>
      <div aria-hidden className={cn('flex flex-col gap-3', DESCRIPTION_PLACE)}>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
        <SubtasksSkeleton />
        {[0, 1, 2].map((row) => (
          <div key={row} className="mt-3 flex flex-col gap-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
      <div
        aria-hidden
        className={cn('flex flex-col gap-3', CONVERSATIONS_PLACE)}
      >
        <Skeleton className="h-4 w-20" />
        {[0, 1].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}
