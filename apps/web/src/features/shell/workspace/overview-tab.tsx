'use client';

import {
  ForksOverview,
  AgentsWidget,
  WaitingWidget,
  DocumentsWidget,
  FilesWidget,
  DelayedWidget,
  ConversationMeterLine,
} from '@overture-os/ui';

import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type {
  ScheduleView,
  SessionTaskView,
  ThreadSummary,
} from '@overture-os/contracts';
import { PlanCompact } from '@/components/assistant-ui/elements/plan';
import { ShellLink } from '@/components/shell-link';
import { usePanelControls } from '@/features/chat/cards/compact-card';
import { FileOpenTarget } from '@/features/chat/conversation-file';
import { useThreadFiles } from '@/features/chat/files-tab';
import {
  useFeedRetry,
  useFeedSelector,
  useOpenTab,
  useOpenAgent,
} from '@/features/chat/feed/feed-context';
import type { FeedState } from '@/features/chat/feed/feed-store';
import {
  orderAgents,
  waitingDecisions,
  withNested,
} from '@/features/chat/feed/to-feed';
import {
  nextRunLine,
  useScheduleList,
} from '@/features/schedules/schedule-parts';
import { TRACKER_ICON, useTrackerTask } from '@/features/tracker/task-card';
import { TrackerStatusIcon } from '@/features/tracker/tracker-status';
import { useThreadForks } from '@/features/shell/chat-header';
import { PANEL_BESIDE_QUERY } from '@/features/shell/use-media-query';
import { usePlanTodos } from '@/lib/shell/chat-tasks';
import type { PanelTab, PanelTabKind } from '@/lib/shell/panel-store';
import { useShellServices } from '@/lib/shell/shell-services';
import { threadPath } from '@/lib/shell-route';
import { GrantedToolsWidget } from './granted-tools-widget';
import {
  grantedToolItems,
  itemsOfResource,
  itemsOfView,
  OverviewList,
  OverviewWidget,
  PREVIEW_ITEMS,
  ROW_BUTTON,
  RowLine,
  rowName,
  widgetHidden,
  type WidgetItems,
} from './overview-widget';
import { PANEL_TAB_ICON } from './panel-tab-icons';
import type { PanelData } from './panel-tabs';

const ScheduleIcon = PANEL_TAB_ICON.schedule;

const TASKS_VIEW: PanelTab = { kind: 'tasks' };
const DOCUMENTS_VIEW: PanelTab = { kind: 'documents' };
const FILES_VIEW: PanelTab = { kind: 'files' };

type ThreadView = Extract<NonNullable<FeedState['view']>, { kind: 'thread' }>;

const selectThreadView = (state: FeedState): ThreadView | null =>
  state.view?.kind === 'thread' ? state.view : null;

const selectReadFailed = (state: FeedState): boolean =>
  state.refreshFailed || state.loadError !== null;

/**
 * The body of the pinned Overview tab: the conversation's widgets in one column, the context line last; the empty line
 * when every widget is read and has no items. It lives in the shell, since only the shell imports every area whose
 * data it gathers, and it is mounted only while the panel is shown with Overview chosen, so its own reads run only
 * then. `views` — the views the menu «+» offers: only theirs open from a heading. A new conversation before its first
 * message shows the empty line alone.
 */
export function OverviewTab({
  data,
  views,
}: {
  data: PanelData;
  views: readonly PanelTab[];
}) {
  const { threadId } = data;
  if (threadId === null)
    return (
      <OverviewColumn>
        <OverviewEmpty />
      </OverviewColumn>
    );
  return <ThreadOverview threadId={threadId} data={data} views={views} />;
}

function OverviewColumn({ children }: { children: ReactNode }) {
  return <div className="flex w-full max-w-160 flex-col gap-2">{children}</div>;
}

function OverviewEmpty() {
  const t = useTranslations('shell.panel.overview');
  return <p className="text-muted-foreground text-body">{t('empty')}</p>;
}

function ThreadOverview({
  threadId,
  data,
  views,
}: {
  threadId: string;
  data: PanelData;
  views: readonly PanelTab[];
}) {
  const view = useFeedSelector(selectThreadView, null);
  const failed = useFeedSelector(selectReadFailed, false);
  const read = { view, failed, ...useFeedRetry() };
  const fromView = <T,>(
    itemsOf: (view: ThreadView) => readonly T[],
  ): WidgetItems<T> => itemsOfView(read, itemsOf);
  const waiting = fromView(waitingDecisions);
  const { feedTargets } = useShellServices();
  const closeShelf = useCloseShelf();
  const agents = fromView((thread) => withNested(orderAgents(thread.children)));
  const tasks = itemsOfResource(data.chatTasks.tasks, (list) => list.tasks);
  const documents = itemsOfResource(data.documents, (list) => list.documents);
  const files = itemsOfResource(useThreadFiles(threadId), (list) => list.files);
  const schedules = itemsOfResource(useScheduleList(), (list) =>
    list.schedules.filter((schedule) => shownSchedule(schedule, threadId)),
  );
  const delayed = fromView((thread) => thread.delayed);
  // The task's title and the forks' count come with the view; their widgets read the rest while they stand.
  const task = fromView((thread) =>
    thread.trackerTask === null ? [] : [thread.trackerTask],
  );
  const forkCount = fromView(({ thread }) =>
    thread.forkCount === 0 ? [] : [thread.forkCount],
  );
  const granted = grantedToolItems(read);
  const offered = new Set<PanelTabKind>(views.map((tab) => tab.kind));
  const empty = [
    waiting,
    agents,
    tasks,
    documents,
    files,
    schedules,
    delayed,
    task,
    forkCount,
    granted,
  ].every(widgetHidden);
  return (
    <OverviewColumn>
      <WaitingWidget
        widget={waiting}
        rootAgentId={view?.chat.rootAgentId ?? null}
        reveal={(decisionId) => {
          closeShelf();
          feedTargets.open({
            kind: 'decision',
            source: { kind: 'thread', threadId },
            decisionId,
          });
        }}
      />
      <AgentsWidget widget={agents} onOpen={useOpenAgent()} />
      <PlanWidget widget={tasks} offered={offered.has('tasks')} />
      <DocumentsWidget
        widget={documents}
        threadId={threadId}
        onOpen={useOpenView(DOCUMENTS_VIEW, offered.has('documents'))}
        openDocument={useOpenTab('document')}
      />
      <FilesWidget
        widget={files}
        onOpen={useOpenView(FILES_VIEW, offered.has('files'))}
        renderTarget={(file, className, children) => (
          <FileOpenTarget file={file} threadId={threadId} className={className}>
            {children}
          </FileOpenTarget>
        )}
      />
      <SchedulesWidget widget={schedules} />
      <DelayedWidget widget={delayed} />
      <TaskWidget widget={task} />
      <ForksWidget widget={forkCount} threadId={threadId} />
      <GrantedToolsWidget key={threadId} widget={granted} />
      {empty && <OverviewEmpty />}
      <ConversationMeterLine chat={view?.chat ?? null} />
    </OverviewColumn>
  );
}

/** A schedule of this conversation that still runs or waits to resume. */
const shownSchedule = (schedule: ScheduleView, threadId: string): boolean =>
  schedule.conversation?.id === threadId &&
  (schedule.state === 'active' || schedule.state === 'paused');

/** The opener of a view's tab from its heading; null when the menu «+» does not offer the view. */
function useOpenView(
  tab: PanelTab,
  offered: boolean,
): ((button: HTMLElement) => void) | null {
  const openTab = useOpenTab(tab.kind);
  if (!offered || openTab === null) return null;
  return (button) => openTab(tab, button);
}

/**
 * Below 1024 px the panel is a shelf over the conversation: a row that opens something there closes it first, so the shelf, closing, finds the focus outside itself and leaves it.
 */
function useCloseShelf(): () => void {
  const { panel } = useShellServices();
  return () => {
    if (panel.getState().open && !window.matchMedia(PANEL_BESIDE_QUERY).matches)
      panel.toggle();
  };
}

/** «Plan»: the plan element itself with three tasks; the rest open in place under its own «N more». */
function PlanWidget({
  widget,
  offered,
}: {
  widget: WidgetItems<SessionTaskView>;
  offered: boolean;
}) {
  const t = useTranslations('shell.panel.overview');
  const tViews = useTranslations('shell.panel.views');
  const planTodos = usePlanTodos();
  return (
    <OverviewWidget
      Icon={PANEL_TAB_ICON.tasks}
      heading={tViews('tasks')}
      widget={widget}
      count={(tasks) =>
        t('planCount', {
          done: tasks.filter((task) => task.status === 'completed').length,
          total: tasks.length,
        })
      }
      onOpen={useOpenView(TASKS_VIEW, offered)}
    >
      {(tasks) => (
        <PlanCompact
          todos={planTodos(tasks)}
          maxVisibleTodos={PREVIEW_ITEMS}
          className="-mx-1"
        />
      )}
    </OverviewWidget>
  );
}

/** «Schedules»: this conversation's active and paused schedules by their next run; a row opens the schedule's tab. */
function SchedulesWidget({ widget }: { widget: WidgetItems<ScheduleView> }) {
  const t = useTranslations('shell.panel.overview');
  const tSchedules = useTranslations('schedules');
  const format = useFormatter();
  const openSchedule = useOpenTab('schedule');
  const controls = usePanelControls();
  return (
    <OverviewWidget
      Icon={ScheduleIcon}
      heading={t('schedules')}
      widget={widget}
      count={(schedules) => String(schedules.length)}
    >
      {(schedules) => (
        <OverviewList items={schedules} keyOf={(schedule) => schedule.id}>
          {(schedule) => {
            const when = nextRunLine(tSchedules, format, schedule);
            const row = (
              <RowLine
                icon={
                  <ScheduleIcon
                    aria-hidden
                    className="text-muted-foreground size-3.5"
                  />
                }
                text={schedule.name}
                aside={when}
              />
            );
            if (openSchedule === null) return row;
            return (
              <button
                type="button"
                aria-label={rowName(schedule.name, when)}
                aria-controls={controls}
                onClick={(event) =>
                  openSchedule(
                    {
                      kind: 'schedule',
                      scheduleId: schedule.id,
                      name: schedule.name,
                    },
                    event.currentTarget,
                  )
                }
                className={ROW_BUTTON}
              >
                {row}
              </button>
            );
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

type LinkedTask = NonNullable<ThreadView['trackerTask']>;

/** «Task»: the tracker task the conversation works on, its title from the view at once; no count. */
function TaskWidget({ widget }: { widget: WidgetItems<LinkedTask> }) {
  const t = useTranslations('shell.panel.overview');
  return (
    <OverviewWidget Icon={TRACKER_ICON} heading={t('task')} widget={widget}>
      {(tasks) => (
        <OverviewList items={tasks} keyOf={(task) => task.id}>
          {(task) => <TaskRow task={task} />}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** The task's row: its status icon comes with one read of the task while the row stands; the row opens its tab. */
function TaskRow({ task }: { task: LinkedTask }) {
  const tStatus = useTranslations('tracker.status');
  const openTask = useOpenTab('task');
  const controls = usePanelControls();
  const status = useTrackerTask(task.id).data?.status;
  const row = (
    <RowLine
      icon={status === undefined ? null : <TrackerStatusIcon status={status} />}
      text={task.title}
      aside=""
    />
  );
  if (openTask === null) return row;
  return (
    <button
      type="button"
      aria-label={rowName(
        task.title,
        status === undefined ? '' : tStatus(status),
      )}
      aria-controls={controls}
      onClick={(event) =>
        openTask(
          { kind: 'task', taskId: task.id, name: task.title },
          event.currentTarget,
        )
      }
      className={ROW_BUTTON}
    >
      {row}
    </button>
  );
}

/** «Branches»: mounted only while the conversation has forks, so a conversation without them reads nothing. */
function ForksWidget({
  widget,
  threadId,
}: {
  /** The forks' count from the conversation's view; no item — no forks. */
  widget: WidgetItems<number>;
  threadId: string;
}) {
  if (widget.status !== 'ready') return <ForksFrame widget={widget} />;
  const [forkCount] = widget.items;
  if (forkCount === undefined) return null;
  return <ForksRead threadId={threadId} forkCount={forkCount} />;
}

function ForksRead({
  threadId,
  forkCount,
}: {
  threadId: string;
  forkCount: number;
}) {
  const forks = useThreadForks(threadId, forkCount);
  return <ForksFrame widget={itemsOfResource(forks, (list) => list.threads)} />;
}

function ForksFrame({ widget }: { widget: WidgetItems<ThreadSummary> }) {
  const closeShelf = useCloseShelf();
  return (
    <ForksOverview
      widget={widget}
      renderLink={(fork, props) => (
        <ShellLink {...props} href={threadPath(fork.id)} onClick={closeShelf} />
      )}
    />
  );
}
