'use client';

import { threadPath } from '@overture-os/contracts';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import type { SessionTaskView, ThreadSummary } from '@overture-os/contracts';
import type { PanelTab, PanelTabKind } from '@overture-os/client';
import { type FeedState, waitingDecisions } from '@overture-os/client';
import { ForksOverview } from '../../../conversation-forks';
import {
  AgentsWidget,
  WaitingWidget,
  DocumentsWidget,
  FilesWidget,
  DelayedWidget,
} from '../../../conversation-overview';
import {
  SchedulesWidget,
  useThreadSchedules,
} from '../../schedules/schedules-widget';
import { TaskWidget } from '../../tracker/task-widget';
import { ConversationMeterLine } from '../../../conversation-meter';
import { PANEL_BESIDE_QUERY } from '../../../workspace-panel';
import {
  grantedToolItems,
  itemsOfResource,
  itemsOfView,
  OverviewWidget,
  PREVIEW_ITEMS,
  widgetHidden,
  type WidgetItems,
} from '../../../overview-widget';
import { PlanCompact } from '../../../plan';
import { orderAgents, withNested } from '../../../agent-tree';
import { ShellLink } from '../../../shell-link';
import { FileOpenTarget } from '../../chat/conversation-file';
import { useThreadFiles } from '../../chat/files-tab';
import {
  useFeedRetry,
  useFeedSelector,
  useOpenTab,
  useOpenAgent,
} from '../../chat/feed/feed-context';
import { usePlanTodos } from '../../../lib/shell/chat-tasks';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useThreadForks } from '../chat-header';
import { GrantedToolsWidget } from './granted-tools-widget';
import { PANEL_TAB_ICON } from './panel-tab-icons';
import type { PanelData } from './panel-tabs';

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
 * then. `views` — the views the menu «+» offers: only theirs open from a heading. A new conversation before its first message shows the empty line alone.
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
  const schedules = useThreadSchedules(threadId);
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
        view={view}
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
      {view?.chat.cli == null && (
        <ConversationMeterLine chat={view?.chat ?? null} />
      )}
    </OverviewColumn>
  );
}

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
