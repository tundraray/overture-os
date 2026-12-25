'use client';

import { ClockArrowUp, GitBranchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type {
  AgentNode,
  Confirmation,
  DelayedMessage,
  DocumentSummary,
  ScheduleView,
  SessionTaskView,
  ThreadFile,
  ThreadSummary,
} from '@overture-os/contracts';
import { agentStatusGlyph, agentStatusView } from '@/components/agent-status';
import { useValueText } from '@/components/announcer';
import { ApprovalCardSummary } from '@/components/assistant-ui/elements/approval-card';
import { FileName as FileNameSlot } from '@/components/assistant-ui/elements/file';
import { PlanCompact } from '@/components/assistant-ui/elements/plan';
import { ShellLink } from '@/components/shell-link';
import { SubagentRow } from '@/components/assistant-ui/elements/subagent-list';
import { useSecondsSince } from '@/hooks/use-seconds-since';
import { usePanelControls } from '@/features/chat/cards/compact-card';
import { entryText } from '@/features/chat/cards/queue-tray';
import {
  FileName,
  FileOpenTarget,
  fileKindIcon,
} from '@/features/chat/conversation-file';
import { useThreadFiles } from '@/features/chat/files-tab';
import {
  useFeedRetry,
  useFeedSelector,
  useOpenAgent,
  useOpenTab,
} from '@/features/chat/feed/feed-context';
import type { FeedState } from '@/features/chat/feed/feed-store';
import {
  subtreeWaits,
  waitingDecisions,
  waitingSourceOf,
  waitingTitleOf,
} from '@/features/chat/feed/to-feed';
import { ConversationMeterLine } from '@/features/chat/thread/conversation-meter';
import {
  nextRunLine,
  useScheduleList,
} from '@/features/schedules/schedule-parts';
import { TRACKER_ICON, useTrackerTask } from '@/features/tracker/task-card';
import { TrackerStatusIcon } from '@/features/tracker/tracker-status';
import { useThreadForks } from '@/features/shell/chat-header';
import { PANEL_BESIDE_QUERY } from '@/features/shell/use-media-query';
import { agentDescription } from '@/i18n/builtin-name';
import {
  formatComingTime,
  formatFileSize,
  formatListTime,
  formatRunMinutes,
} from '@/i18n/formats';
import { usePlanTodos } from '@/lib/shell/chat-tasks';
import type { PanelTab, PanelTabKind } from '@/lib/shell/panel-store';
import { useShellServices } from '@/lib/shell/shell-services';
import { threadPath } from '@/lib/shell-route';
import type { Announcement } from '@/lib/live/announcer-store';
import { cn } from '@/lib/utils';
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

const DocumentIcon = PANEL_TAB_ICON.document;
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
  const locale = useLocale();
  const view = useFeedSelector(selectThreadView, null);
  const failed = useFeedSelector(selectReadFailed, false);
  const read = { view, failed, ...useFeedRetry() };
  const fromView = <T,>(
    itemsOf: (view: ThreadView) => readonly T[],
  ): WidgetItems<T> => itemsOfView(read, itemsOf);
  const waiting = fromView((thread) =>
    waitingDecisions(thread).map((decision): Waiting => ({
      decision,
      source: waitingSourceOf(thread, decision, locale),
    })),
  );
  const agents = fromView((thread) => overviewAgents(thread.children));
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
      <WaitingWidget widget={waiting} threadId={threadId} />
      <AgentsWidget widget={agents} />
      <PlanWidget widget={tasks} offered={offered.has('tasks')} />
      <DocumentsWidget
        widget={documents}
        threadId={threadId}
        offered={offered.has('documents')}
      />
      <FilesWidget
        widget={files}
        threadId={threadId}
        offered={offered.has('files')}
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

const time = (at: string): number => Date.parse(at);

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

/** A waiting card and who asks it, as the stack's head shows them. */
type Waiting = { decision: Confirmation; source: Announcement | null };

/**
 * «Waiting for you»: the cards of the waiting stack in its order, each row the card's head without its details; a row
 * opens its card in the stack and moves the focus onto its head, Overview staying chosen.
 */
function WaitingWidget({
  widget,
  threadId,
}: {
  widget: WidgetItems<Waiting>;
  threadId: string;
}) {
  const t = useTranslations('shell.panel.overview');
  const look = agentStatusGlyph('awaiting_confirmation');
  return (
    <OverviewWidget
      Icon={look.Icon}
      tone={look.tone}
      heading={t('waiting')}
      widget={widget}
      count={(cards) => String(cards.length)}
    >
      {(cards) => (
        <OverviewList items={cards} keyOf={(card) => card.decision.decisionId}>
          {(card) => <WaitingRow card={card} threadId={threadId} />}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

function WaitingRow({
  card: { decision, source },
  threadId,
}: {
  card: Waiting;
  threadId: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const valueText = useValueText();
  const { feedTargets } = useShellServices();
  const closeShelf = useCloseShelf();
  const title = String(valueText(waitingTitleOf(decision)));
  const at = formatListTime(format, decision.createdAt);
  const asks =
    source === null
      ? undefined
      : t.markup(source.key, { ...source.values, link: (chunks) => chunks });
  return (
    <button
      type="button"
      aria-label={rowName(title, asks ?? '', at)}
      onClick={() => {
        closeShelf();
        feedTargets.open({
          kind: 'decision',
          source: { kind: 'thread', threadId },
          decisionId: decision.decisionId,
        });
      }}
      className={cn(ROW_BUTTON, 'py-1')}
    >
      <ApprovalCardSummary
        title={
          <>
            <span className="text-foreground min-w-0 flex-1 truncate text-ui">
              {title}
            </span>
            <time
              dateTime={decision.createdAt}
              className="text-muted-foreground shrink-0 text-caption tabular-nums"
            >
              {at}
            </time>
          </>
        }
        subtitle={asks}
      >
        {null}
      </ApprovalCardSummary>
    </button>
  );
}

/** The root's direct children: waiting first, then working and queued, then the rest; newest first in each group. */
function overviewAgents(children: readonly AgentNode[]): AgentNode[] {
  const group = (node: AgentNode): number =>
    subtreeWaits(node)
      ? 0
      : node.status === 'working' || node.status === 'awaiting_confirmation'
        ? 1
        : 2;
  return [...children].sort(
    (a, b) => group(a) - group(b) || time(b.createdAt) - time(a.createdAt),
  );
}

/** An agent's working agents for the heading's summary: working, neither waiting nor queued. */
const runningCount = (agents: readonly AgentNode[]): number =>
  agents.filter(
    (node) => agentStatusView(node) === 'working' && !subtreeWaits(node),
  ).length;

function AgentsWidget({ widget }: { widget: WidgetItems<AgentNode> }) {
  const t = useTranslations('shell.panel.overview');
  return (
    <OverviewWidget
      Icon={PANEL_TAB_ICON.agent}
      heading={t('agents')}
      widget={widget}
      count={(agents) => String(agents.length)}
      end={(agents) => {
        const running = runningCount(agents);
        return running > 0 ? t('running', { count: running }) : null;
      }}
    >
      {(agents) => (
        <OverviewList items={agents} keyOf={(node) => node.agentId}>
          {(node) =>
            node.finishedAt === null ? (
              <LiveAgentRow node={node} />
            ) : (
              <AgentRow
                node={node}
                seconds={(time(node.finishedAt) - time(node.createdAt)) / 1000}
              />
            )
          }
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** An agent still at work: its time ticks here only, so the row alone re-renders. */
function LiveAgentRow({ node }: { node: AgentNode }) {
  return (
    <AgentRow node={node} seconds={useSecondsSince(time(node.createdAt))} />
  );
}

/**
 * The agent's row: the subagent block's row without its frame, the run time in the
 * model's place, and why a queued agent waits under it.
 */
function AgentRow({ node, seconds }: { node: AgentNode; seconds: number }) {
  const locale = useLocale();
  const tFormats = useTranslations('formats');
  const tAgents = useTranslations('agents');
  const status = subtreeWaits(node)
    ? 'awaiting_confirmation'
    : agentStatusView(node);
  return (
    <SubagentRow
      onOpen={useOpenAgent()}
      className="hover:bg-state-hover -mx-1 gap-0 rounded-md px-1 py-1 touch:min-h-10"
      item={{
        kind: 'agent',
        key: node.agentId,
        status,
        name: agentDescription(node, locale),
        agentId: node.agentId,
        aside: {
          kind: 'time',
          time: formatRunMinutes(tFormats, seconds),
          note: status === 'queued' ? tAgents('queuedNote') : null,
        },
      }}
    />
  );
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

/** «Documents»: newest first; a row opens the document's tab, the heading the view «Documents». */
function DocumentsWidget({
  widget,
  threadId,
  offered,
}: {
  widget: WidgetItems<DocumentSummary>;
  threadId: string;
  offered: boolean;
}) {
  const tViews = useTranslations('shell.panel.views');
  const format = useFormatter();
  const openDocument = useOpenTab('document');
  return (
    <OverviewWidget
      Icon={PANEL_TAB_ICON.document}
      heading={tViews('documents')}
      widget={widget}
      count={(documents) => String(documents.length)}
      onOpen={useOpenView(DOCUMENTS_VIEW, offered)}
    >
      {(documents) => (
        <OverviewList
          items={documents}
          keyOf={(document) => String(document.id)}
        >
          {(document) => {
            const at = formatListTime(format, document.updatedAt);
            const row = (
              <RowLine
                icon={
                  <DocumentIcon
                    aria-hidden
                    className="text-muted-foreground size-3.5"
                  />
                }
                text={document.title}
                aside={at}
              />
            );
            if (openDocument === null) return row;
            return (
              <button
                type="button"
                aria-label={rowName(document.title, at)}
                onClick={(event) =>
                  openDocument(
                    {
                      kind: 'document',
                      threadId,
                      documentId: document.id,
                      name: document.title,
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

/** «Scheduled»: the delayed messages by their send time; nothing presses — sending and deleting live above the composer. */
function DelayedWidget({ widget }: { widget: WidgetItems<DelayedMessage> }) {
  const t = useTranslations('shell.panel.overview');
  const tQueue = useTranslations('agents.queue');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  return (
    <OverviewWidget
      Icon={ClockArrowUp}
      heading={t('delayed')}
      widget={widget}
      count={(messages) => String(messages.length)}
    >
      {(messages) => (
        <OverviewList items={messages} keyOf={(message) => message.id}>
          {(message) => (
            <RowLine
              text={entryText(
                { text: message.text, files: message.files.length },
                tQueue('files', { count: message.files.length }),
              )}
              aside={formatComingTime(format, tFormats, message.sendAt)}
            />
          )}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** «Files»: newest first; a row opens its file as the view «Files» does, the heading the view itself. */
function FilesWidget({
  widget,
  threadId,
  offered,
}: {
  widget: WidgetItems<ThreadFile>;
  threadId: string;
  offered: boolean;
}) {
  const tViews = useTranslations('shell.panel.views');
  const tFormats = useTranslations('formats');
  return (
    <OverviewWidget
      Icon={PANEL_TAB_ICON.files}
      heading={tViews('files')}
      widget={widget}
      count={(files) => String(files.length)}
      onOpen={useOpenView(FILES_VIEW, offered)}
    >
      {(files) => (
        <OverviewList items={files} keyOf={(file) => file.id}>
          {(file) => {
            const KindIcon = fileKindIcon(file.name);
            return (
              <FileOpenTarget
                file={file}
                threadId={threadId}
                className={ROW_BUTTON}
              >
                <RowLine
                  icon={
                    <KindIcon
                      aria-hidden
                      className="text-muted-foreground size-3.5"
                    />
                  }
                  text={
                    <FileNameSlot className="flex">
                      <FileName name={file.name} />
                    </FileNameSlot>
                  }
                  aside={formatFileSize(tFormats, file.size)}
                />
              </FileOpenTarget>
            );
          }}
        </OverviewList>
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

/** The forks newest first; a row opens the fork in the centre, closing the shelf below 1024 px first. */
function ForksFrame({ widget }: { widget: WidgetItems<ThreadSummary> }) {
  const t = useTranslations('shell.panel.overview');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const closeShelf = useCloseShelf();
  return (
    <OverviewWidget
      Icon={GitBranchIcon}
      heading={t('forks')}
      widget={widget}
      count={(forks) => String(forks.length)}
    >
      {(forks) => (
        <OverviewList items={forks} keyOf={(fork) => fork.id}>
          {(fork) => {
            const title = fork.title ?? tThread('untitled');
            const at = formatListTime(format, fork.createdAt);
            return (
              <ShellLink
                href={threadPath(fork.id)}
                aria-label={rowName(title, at)}
                onClick={closeShelf}
                className={ROW_BUTTON}
              >
                <RowLine
                  icon={
                    <GitBranchIcon
                      aria-hidden
                      className="text-muted-foreground size-3.5"
                    />
                  }
                  text={title}
                  aside={at}
                />
              </ShellLink>
            );
          }}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}
