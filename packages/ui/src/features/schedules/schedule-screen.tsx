'use client';

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { HistoryIcon, LoaderCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import {
  SchedulesErrorCodeSchema,
  type ScheduleRunView,
  type ScheduleView,
} from '@overture-os/contracts';
import {
  describeApiError,
  isApiRequestError,
  schedulesApi,
  schedulesPath,
  startTimer,
  threadPath,
} from '@overture-os/client';
import { isNotFound } from '../../admin-errors';
import { FormWarning } from '../../admin-form';
import { useAppPlatform } from '../../app-platform';
import { Button } from '../../button';
import { ConfirmDialog } from '../../confirm-dialog';
import {
  ActionsMenu,
  DataTable,
  resourceTableState,
  type DataTableColumn,
  type DataTableRow,
} from '../../data-table';
import { focusShellTarget } from '../../focus';
import { FormError } from '../../form-feedback';
import type { Formatter } from '../../formats';
import { leaveTo } from '../../lib/shell/leave-to';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { PageContainer } from '../../page-container';
import { PageHeader } from '../../page-header';
import { useReadErrors } from '../../read-errors';
import { formatRunTime } from '../../schedule-rule-field';
import { ShellLink } from '../../shell-link';
import { Skeleton } from '../../skeleton';
import { StateBadge } from '../../state-badge';
import { ThreadNotice } from '../../thread-notice';
import type { SchedulesTranslator } from '../../translators';
import {
  usePagedResource,
  useResource,
  type PagedResource,
} from '../../use-resource';
import { ScheduleDialog } from './schedule-dialog';
import {
  ruleLine,
  scheduleRefusalText,
  ScheduleStateBadge,
  useReloadAfterTerm,
  zoneLine,
} from './schedule-parts';
import { describeSchedulesError } from './schedules-errors';

/** Rows of the settings skeleton (SH-05, Loading). */
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5] as const;

type Action = 'pause' | 'resume' | 'run';

/**
 * The schedule page `/schedules/<id>`: header, actions and settings, then the history. Both are read on open, after
 * every own change, on every live event and shortly after the next term, so a trigger shows while the page is open,
 * a refused one and the pause it brings too; a re-read by event or term leaves the history alone once "Show more"
 * has added a page. Any 404 — a foreign, deleted or missing schedule — is "Not found", which names nothing of it.
 */
export function ScheduleScreen({ id }: { id: string }) {
  const readErrors = useReadErrors();
  const schedule = useResource(
    () => schedulesApi.get(id),
    id,
    'schedules',
    readErrors,
  );
  const runs = usePagedResource(
    (cursor) =>
      schedulesApi
        .runs(id, cursor)
        .then((page) => ({ items: page.runs, nextCursor: page.nextCursor })),
    id,
    'schedules',
    readErrors,
  );
  const { reload: reloadSchedule } = schedule;
  const { reload: reloadRuns, loadedMore } = runs;
  const reload = useCallback(() => {
    reloadSchedule();
    reloadRuns();
  }, [reloadSchedule, reloadRuns]);
  // A live change comes often while any conversation runs: it must not drop the pages loaded by "Show more".
  const reloadOnChange = useCallback(() => {
    reloadSchedule();
    if (!loadedMore) reloadRuns();
  }, [reloadSchedule, reloadRuns, loadedMore]);
  useReloadOnAnyChange(reloadOnChange);
  useReloadAfterTerm(schedule.data?.nextRunAt, schedule, reloadOnChange);

  if (isNotFound(schedule.error))
    return <ThreadNotice variant="schedule-not-found" />;
  if (schedule.status === 'error')
    return (
      <ThreadNotice variant="schedule-load-error" onRetry={schedule.reload} />
    );
  return (
    <PageContainer variant="narrow">
      {schedule.data === undefined ? (
        <ScheduleSkeleton />
      ) : (
        <SchedulePage schedule={schedule.data} runs={runs} onChanged={reload} />
      )}
    </PageContainer>
  );
}

function SchedulePage({
  schedule,
  runs,
  onChanged,
}: {
  schedule: ScheduleView;
  runs: PagedResource<ScheduleRunView>;
  onChanged: () => void;
}) {
  const t = useTranslations('schedules');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const platform = useAppPlatform();
  const { navigate, logger } = platform;
  const followUp = useFollowUp();
  const { leaveGuard } = useShellServices();
  const [busy, setBusy] = useState<Action | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const scheduleId = schedule.id;

  // UXRD, focus order: once the schedule is on screen, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [scheduleId, logger]);

  const tThread = useTranslations('shell.thread');
  const conversationTitle = titleOf(schedule, tThread('untitled'));
  const replyConversationDeleted =
    schedule.target === 'this_conversation' &&
    schedule.conversation?.deleted === true;
  const conversationGone =
    replyConversationDeleted &&
    schedule.pausedBecause === 'conversation_deleted';
  const completed = schedule.state === 'completed';

  /** One action at a time; the page reads the schedule and its history again whatever the answer. */
  async function act<T>(
    action: Action,
    request: () => Promise<T>,
    done: (value: T) => void,
  ): Promise<void> {
    if (busy !== null) return;
    setBusy(action);
    const durationMs = startTimer();
    const fields = () => ({ scheduleId, durationMs: durationMs() });
    try {
      const value = await request();
      logger.info(`schedules: ${action}`, fields());
      done(value);
    } catch (cause) {
      logger.warn(`schedules: ${action} refused`, {
        ...fields(),
        ...describeApiError(cause),
      });
      // MC-9: a `this_conversation` schedule whose conversation is gone has nowhere to send; "Edit" fixes it.
      if (
        isApiRequestError(cause) &&
        cause.code === SchedulesErrorCodeSchema.enum.SCHEDULE_NOT_RUNNABLE &&
        replyConversationDeleted
      )
        toast.error(
          t('notices.conversationGone', { title: conversationTitle }),
          {
            action: { label: t('page.edit'), onClick: () => setEditing(true) },
          },
        );
      else
        toast.error(
          describeSchedulesError(tErrors, cause, { where: 'action' }).text,
        );
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  const pause = (): void =>
    void act(
      'pause',
      () => schedulesApi.pause(scheduleId),
      () => toast.success(t('notices.paused')),
    );
  const resume = (): void =>
    void act(
      'resume',
      () => schedulesApi.resume(scheduleId),
      (saved) =>
        toast.success(
          t('notices.resumed', {
            at:
              saved.nextRunAt === null
                ? '—'
                : formatRunTime(format, saved.nextRunAt, saved.timeZone),
          }),
        ),
    );
  const run = (): void =>
    void act(
      'run',
      () => schedulesApi.run(scheduleId),
      ({ conversationId, refusal }) => {
        if (refusal !== null) {
          toast.warning(
            t('notices.notSent', { reason: scheduleRefusalText(t, refusal) }),
          );
          return;
        }
        toast.success(t('notices.sent'), {
          action: conversationId !== null && {
            label: t('notices.openConversation'),
            // The notice outlives the page: another screen may hold unsaved changes by now.
            onClick: () =>
              leaveTo({
                platform,
                leaveGuard,
                address: threadPath(conversationId),
              }),
          },
        });
      },
    );

  async function remove(): Promise<void> {
    const durationMs = startTimer();
    const fields = () => ({ scheduleId, durationMs: durationMs() });
    try {
      await schedulesApi.remove(scheduleId);
    } catch (cause) {
      logger.warn('schedules: delete refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      throw cause;
    }
    logger.info('schedules: deleted', fields());
    toast.success(t('notices.deleted'));
    followUp(() => navigate(schedulesPath(), { replace: true }));
  }

  const editButton = (
    <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
      {t('page.edit')}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={schedule.name}
        parents={[{ title: t('list.title'), href: schedulesPath() }]}
        badge={<ScheduleStateBadge state={schedule.state} />}
      >
        {editButton}
        {!completed && (
          <ActionButton
            busy={busy}
            action={schedule.state === 'paused' ? 'resume' : 'pause'}
            disabled={schedule.state === 'paused' && conversationGone}
            onClick={schedule.state === 'paused' ? resume : pause}
          >
            {schedule.state === 'paused' ? t('page.resume') : t('page.pause')}
          </ActionButton>
        )}
        <ActionButton busy={busy} action="run" onClick={run}>
          {t('page.runNow')}
        </ActionButton>
        <ActionsMenu
          name={schedule.name}
          actions={[
            { label: t('page.delete'), onSelect: () => setDeleting(true) },
          ]}
        />
      </PageHeader>
      {conversationGone && schedule.conversation !== null && (
        <FormWarning>
          <p>{t('page.pausedDeleted', { title: conversationTitle })}</p>
          <div className="mt-2">{editButton}</div>
        </FormWarning>
      )}
      <Settings schedule={schedule} />
      <History schedule={schedule} runs={runs} />
      <ScheduleDialog
        mode={{ kind: 'edit', schedule }}
        open={editing}
        onOpenChange={setEditing}
        onSaved={onChanged}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteDialog.title')}
        body={t('deleteDialog.body', { name: schedule.name })}
        confirmLabel={t('deleteDialog.confirm')}
        onConfirm={remove}
        renderError={(cause) => (
          <FormError>
            {describeSchedulesError(tErrors, cause, { where: 'action' }).text}
          </FormError>
        )}
      />
    </>
  );
}

/**
 * An action of the header. While any action runs it is unavailable only to the pointer (`aria-disabled`), so the
 * focused button keeps focus — "Pause" and "Resume" swap in the same button (UXRD, focus order).
 */
function ActionButton({
  busy,
  action,
  disabled = false,
  onClick,
  children,
}: {
  busy: Action | null;
  action: Action;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="aria-disabled:opacity-50"
      disabled={disabled}
      aria-disabled={busy !== null || undefined}
      onClick={busy === null ? onClick : undefined}
    >
      {busy === action && <LoaderCircle aria-hidden className="animate-spin" />}
      {children}
    </Button>
  );
}

/** The title of the conversation the schedule was created in; an untitled one reads as the list names it. */
const titleOf = (schedule: ScheduleView, untitled: string): string => {
  const title = schedule.conversation?.title.trim() ?? '';
  return title === '' ? untitled : title;
};

/** SH-05 pairs (MC-8, chat-scheduling SP-02): the label over the value below 640 px, at its left from 640 px. */
function Settings({ schedule }: { schedule: ScheduleView }) {
  const t = useTranslations('schedules');
  const tAgent = useTranslations('common.agentField');
  const format = useFormatter();
  const tThread = useTranslations('shell.thread');
  const conversation = schedule.conversation;
  const conversationTitle = titleOf(schedule, tThread('untitled'));
  const conversationLink = (chunks: ReactNode) =>
    conversation === null ? (
      chunks
    ) : (
      <ShellLink
        href={threadPath(conversation.id)}
        className="rounded-sm text-foreground underline underline-offset-2"
      >
        {chunks}
      </ShellLink>
    );
  const target =
    schedule.target === 'new_conversation'
      ? t('dialog.newConversation')
      : conversation === null || conversation.deleted
        ? t('dialog.namedConversation', { title: conversationTitle })
        : t.rich('page.replyTo', {
            title: conversationTitle,
            link: conversationLink,
          });

  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-ui sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-y-2">
      <Pair label={t('page.instruction')}>
        <span className="whitespace-pre-wrap wrap-break-word">
          {schedule.instruction}
        </span>
      </Pair>
      <Pair label={t('page.agent')}>
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="wrap-break-word">
            {schedule.agent?.name ?? tAgent('chatAgent')}
          </span>
          {schedule.agent?.available === false && (
            <StateBadge state="off">{t('page.agentUnavailable')}</StateBadge>
          )}
        </span>
      </Pair>
      <Pair label={t('page.when')}>
        {ruleLine(t, format, schedule.rule)}
        {' · '}
        {zoneLine(t, schedule.timeZone)}
      </Pair>
      <Pair label={t('page.next')}>
        <span className="tabular-nums">
          {schedule.nextRunAt === null
            ? '—'
            : formatRunTime(format, schedule.nextRunAt, schedule.timeZone)}
        </span>
      </Pair>
      <Pair label={t('page.target')}>{target}</Pair>
      <Pair label={t('page.access')}>
        {t(`dialog.access.${schedule.access}`)}
      </Pair>
    </dl>
  );
}

function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-2 text-muted-foreground first:pt-0 sm:pt-0">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </>
  );
}

/** The triggers, latest first, 20 at a time; a new one shows on top while the page is open, unannounced. */
function History({
  schedule,
  runs,
}: {
  schedule: ScheduleView;
  runs: PagedResource<ScheduleRunView>;
}) {
  const t = useTranslations('schedules');
  const format = useFormatter();
  const headingId = useId();
  const columns: readonly DataTableColumn[] = [
    { header: t('history.columns.time') },
    // Shrinks, so the reason of a refused trigger wraps instead of scrolling the table.
    { header: t('history.columns.conversation'), shrinks: true },
  ];
  const state = resourceTableState(
    { ...runs, data: runs.items },
    t('history.loadFailed'),
    (items) => ({
      rows: items.map((run) => runRow(run, schedule.timeZone, t, format)),
      empty: {
        Icon: HistoryIcon,
        title: t('history.emptyTitle'),
        description:
          schedule.nextRunAt === null
            ? undefined
            : t('history.emptyFirst', {
                at: formatRunTime(
                  format,
                  schedule.nextRunAt,
                  schedule.timeZone,
                ),
              }),
      },
      more:
        runs.nextCursor === null
          ? undefined
          : {
              onLoadMore: runs.loadMore,
              loading: runs.loadingMore,
              error:
                runs.loadMoreError === undefined
                  ? undefined
                  : t('history.loadFailed'),
            },
    }),
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-ui font-medium">
        {t('history.title')}
      </h2>
      <DataTable
        caption={t('history.title')}
        columns={columns}
        state={state}
        twoLines
      />
    </section>
  );
}

const LINK_CLASS =
  'rounded-sm underline underline-offset-2 focus-inset touch:py-3';

/** A link to the conversation the trigger wrote to, or why it was not sent; «—» when that conversation is deleted. */
function runOutcome(
  { conversationId, refusal }: ScheduleRunView,
  at: string,
  t: SchedulesTranslator,
): ReactNode {
  if (refusal !== null)
    return (
      <span key="conversation" className="wrap-break-word whitespace-normal">
        {t('notSent', { reason: scheduleRefusalText(t, refusal) })}
      </span>
    );
  if (conversationId === null) return '—';
  return (
    <ShellLink
      key="conversation"
      href={threadPath(conversationId)}
      aria-label={t('history.openLabel', { at })}
      className={LINK_CLASS}
    >
      {t('history.open')}
    </ShellLink>
  );
}

function runRow(
  run: ScheduleRunView,
  timeZone: string,
  t: SchedulesTranslator,
  format: Formatter,
): DataTableRow {
  const at = formatRunTime(format, run.dueAt, timeZone);
  return {
    key: run.id,
    name: at,
    cells: [
      <span key="time" className="inline-flex flex-wrap items-center gap-2">
        <span className="tabular-nums">{at}</span>
        {run.manual && (
          <StateBadge variant="source">{t('history.manual')}</StateBadge>
        )}
      </span>,
      runOutcome(run, at, t),
    ],
  };
}

/** SH-05 Loading: the settings pairs and the history table as skeletons. */
function ScheduleSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-6">
      <div aria-hidden className="flex flex-col gap-3">
        {SKELETON_ROWS.map((row) => (
          <div key={row} className="flex gap-4">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        {SKELETON_ROWS.map((row) => (
          <Skeleton key={row} className="h-6 w-full" />
        ))}
      </div>
    </div>
  );
}
