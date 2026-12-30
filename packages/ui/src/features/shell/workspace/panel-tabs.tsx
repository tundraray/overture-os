'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  type FC,
} from 'react';
import {
  useFormatter,
  useLocale,
  useMessages,
  useTranslations,
} from 'use-intl';
import { LanguageSchema } from '@overture-os/contracts';
import type {
  AgentNode,
  ConversationTraining,
  PluginActions,
  ThreadDocumentsView,
} from '@overture-os/contracts';

import {
  tabKey,
  type PanelTab,
  type PanelTabKind,
  launchNodesOf,
} from '@overture-os/client';
import { fileKindIcon } from '../../../conversation-file';
import { agentDescription } from '../../../builtin-name';
import { pluginName } from '../../../plugin-action';
import { WorkspaceTabs } from '../../../workspace-tabs';
import { selectedPillElement } from '../../../workspace-panel';
import { isHeld } from '../../../documents/leave-guard';
import { useKeyboardInset } from '../../../use-keyboard-inset';
import type { Resource } from '../../../use-resource';
import { formatListTime } from '../../../formats';
import { focusShellTarget } from '../../../focus';
import { SessionTaskList } from '../../../session-task-list';
import { useFeedSelector } from '../../chat/feed/feed-context';
import { FilesTab } from '../../chat/files-tab';
import { VisualizationTab } from '../../chat/inline-vis/visualization-tab';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useIsAssistant } from '../../../lib/shell/use-assistant';
import type { ChatTasks } from '../../../lib/shell/chat-tasks';
import { DocumentTab, DocumentsTab } from '../../chat/cards/notepad-document';
import { FileTab } from '../../chat/file-tab';
import { McpAppTab } from '../../chat/mcp-app/mcp-app-tab';
import { ActivityTab } from '../../activities/activity-tab';
import { AppTab } from '../../apps/app-tab';
import type { OpenPlugin } from '../../apps/plugin-calls';
import { ScheduleTab } from '../../schedules/schedule-card';
import { TaskTab } from '../../tracker/task-card';
import { RunTab } from '../../training/run-tab';
import { AgentTab } from '../../agents/agent-tab';
import { MyMemoryTable } from '../../account/my-memory-table';
import { BesideName, BesideTabBody } from './beside-tab';
import { OutlineTab } from './outline-tab';
import { OverviewTab } from './overview-tab';
import { PANEL_TAB_ICON } from './panel-tab-icons';
import { FocusSchema } from './schema-panel';
import { useLogger } from '../../../app-platform';

/** What the tabs of the conversation on screen read besides their params. */
export type PanelData = {
  threadId: string | null;
  /** Where a shipped plugin's tab is open; `null` — a conversation the server does not have yet. */
  place: OpenPlugin['place'] | null;
  projectId: OpenPlugin['projectId'];
  chatTasks: ChatTasks;
  documents: Resource<ThreadDocumentsView>;
  /** The shipped plugins with their actions. */
  plugins: Resource<PluginActions[]>;
  /** The run of a training's own conversation or of a chat's test run; null elsewhere. */
  run: ConversationTraining;
  focus: Parameters<typeof FocusSchema>[0]['focus'];
};

const PanelDataContext = createContext<PanelData | null>(null);

function usePanelData(): PanelData {
  const data = useContext(PanelDataContext);
  if (data === null) throw new Error('PanelDataContext is missing');
  return data;
}

type TabOf<K extends PanelTabKind> = Extract<PanelTab, { kind: K }>;

type BodyProps<T> = { tab: T; onClose: () => void };

/**
 * A kind of tab (feed-widgets design-web.md, «Вид вкладки»): the pill's name and the body, its icon in `PANEL_TAB_ICON`; `Hint` — what the
 * pill's tooltip always shows, where the name alone does not say it (a widget's server, an agent's start).
 */
type TabView<K extends PanelTabKind> = {
  Label: FC<{ tab: TabOf<K> }>;
  Hint?: FC<{ tab: TabOf<K> }>;
  Body: FC<BodyProps<TabOf<K>>>;
};

/** One shape for any tab: every entry takes at least its own tab, so any entry fits it. */
type AnyTabView = {
  Label: FC<{ tab: PanelTab }>;
  Hint?: FC<{ tab: PanelTab }>;
  Body: FC<BodyProps<PanelTab>>;
};

/** The name of a view of the conversation, without a count (UXRD FW-01). */
function ViewName({
  view,
}: {
  view:
    | 'schema'
    | 'outline'
    | 'tasks'
    | 'documents'
    | 'files'
    | 'memory'
    | 'activity';
}) {
  const t = useTranslations('shell.panel.views');
  return t(view);
}

function RunName() {
  const t = useTranslations('library');
  const { run } = usePanelData();
  return t(run?.testRun === true ? 'testRun.tab' : 'training.tab');
}

/** An item's pill: the name its card or list showed, kept in the tab's params (KD-4); it reads nothing. */
function ItemName({ tab }: { tab: { name: string } }) {
  return tab.name;
}

/** The tab's agent in the conversation's tree; null until the tree holds it. */
const useTabAgent = (agentId: string): AgentNode | null =>
  useFeedSelector(
    (state) => launchNodesOf(state.view?.children ?? [], [agentId])[0] ?? null,
    null,
  );

/** A sub-agent's pill: the agent's own name, whichever place opened the tab. */
function AgentName({ tab }: { tab: TabOf<'agent'> }) {
  const locale = LanguageSchema.parse(useLocale());
  const agent = useTabAgent(tab.agentId);
  return agent === null ? tab.name : agentDescription(agent, locale);
}

/** The name on one line and the start time, which tells an agent from the one started over from it. */
function AgentHint({ tab }: { tab: TabOf<'agent'> }) {
  const format = useFormatter();
  const agent = useTabAgent(tab.agentId);
  return (
    <>
      <span className="min-w-0 truncate">
        <AgentName tab={tab} />
      </span>
      {agent !== null && (
        <span className="shrink-0 tabular-nums">
          · {formatListTime(format, agent.createdAt)}
        </span>
      )}
    </>
  );
}

/** The view «Memory» (EL-12): the MC-9 line over the table of «My memory». */
function MemoryBody() {
  const t = useTranslations('account.memory');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-caption">{t('intro')}</p>
      <MyMemoryTable threadId={usePanelData().threadId} />
    </div>
  );
}

/**
 * The tabs the panel holds (feed-widgets KD-2): views of the conversation keep their own bodies (UXRD FW-03), items
 * read themselves by their key with the FW-03 states (KD-4).
 */
const PANEL_TABS: { [K in PanelTabKind]: TabView<K> } = {
  schema: {
    Label: () => <ViewName view="schema" />,
    Body: function SchemaBody() {
      return <FocusSchema focus={usePanelData().focus} />;
    },
  },
  outline: {
    Label: () => <ViewName view="outline" />,
    Body: function OutlineBody() {
      return <OutlineTab threadId={usePanelData().threadId} />;
    },
  },
  tasks: {
    Label: () => <ViewName view="tasks" />,
    Body: function TasksBody() {
      return (
        <SessionTaskList
          tasks={usePanelData().chatTasks.tasks}
          layout="panel"
        />
      );
    },
  },
  documents: {
    Label: () => <ViewName view="documents" />,
    Body: function DocumentsBody() {
      const { threadId, documents } = usePanelData();
      return <DocumentsTab threadId={threadId} documents={documents} />;
    },
  },
  files: {
    Label: () => <ViewName view="files" />,
    Body: function FilesBody() {
      return <FilesTab threadId={usePanelData().threadId} />;
    },
  },
  memory: {
    Label: () => <ViewName view="memory" />,
    Body: MemoryBody,
  },
  run: {
    Label: RunName,
    Body: function RunBody() {
      const { run, threadId } = usePanelData();
      return run === null || threadId === null ? null : (
        <RunTab run={run} threadId={threadId} />
      );
    },
  },
  activity: {
    Label: () => <ViewName view="activity" />,
    Body: function ActivityBody({ tab }) {
      const { threadId } = usePanelData();
      return threadId === null ? null : (
        <ActivityTab threadId={threadId} activityId={tab.activityId} />
      );
    },
  },
  beside: {
    Label: ({ tab }) => <BesideName threadId={tab.threadId} />,
    // Another conversation mounts a fresh runtime and field (design-beside.md, KD-1).
    Body: ({ tab, onClose }) => (
      <BesideTabBody
        key={tab.threadId}
        threadId={tab.threadId}
        onClose={onClose}
      />
    ),
  },
  agent: {
    Label: AgentName,
    Hint: AgentHint,
    Body: ({ tab, onClose }) => (
      // Another agent mounts a fresh feed store, runtime and field.
      <AgentTab
        key={tab.agentId}
        agentId={tab.agentId}
        name={tab.name}
        onClose={onClose}
      />
    ),
  },
  document: {
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      // Another document's tab starts on its text, with its own editor.
      <DocumentTab
        key={tabKey(tab)}
        documentId={tab.documentId}
        draftKey={tabKey(tab)}
        onClose={onClose}
      />
    ),
  },
  visualization: {
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      <VisualizationTab visualization={tab} onClose={onClose} />
    ),
  },
  mcp_app: {
    Label: ItemName,
    // The server's name is in the pill's tooltip (mcp-app-frame.md, «Во вкладке панели»).
    Hint: ({ tab }) => `${tab.name} · ${tab.server}`,
    Body: ({ tab, onClose }) => (
      // Another call's tab loads its own page.
      <McpAppTab key={tabKey(tab)} app={tab} onClose={onClose} />
    ),
  },
  schedule: {
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      // Another schedule's tab starts a fresh read and a fresh form.
      <ScheduleTab
        key={tab.scheduleId}
        scheduleId={tab.scheduleId}
        onClose={onClose}
      />
    ),
  },
  file: {
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      // Another file's tab starts a fresh read and a fresh image state.
      <FileTab key={tab.fileId} tab={tab} onClose={onClose} />
    ),
  },
  app: {
    Label: ItemName,
    Body: function AppBody({ tab, onClose }) {
      const { plugins, place, projectId } = usePanelData();
      return (
        <AppTab
          // Another app's tab starts a fresh read and a fresh screen.
          key={tab.appId}
          appId={tab.appId}
          plugins={plugins}
          place={place}
          projectId={projectId}
          onClose={onClose}
        />
      );
    },
  },
  task: {
    Label: ItemName,
    Body: function TaskBody({ tab, onClose }) {
      return (
        <TaskTab
          // Another task's tab starts a fresh read, without the previous task's state.
          key={tab.taskId}
          taskId={tab.taskId}
          conversationId={usePanelData().threadId}
          onClose={onClose}
        />
      );
    },
  },
};

/** TypeScript does not pair a tab's kind with its entry; the registry's type does. */
const viewOf = (tab: PanelTab): AnyTabView =>
  PANEL_TABS[tab.kind] as AnyTabView;

/** A file's pill shows its kind's icon (file-preview FP-04); any other tab its kind's. */
function PillIcon({ tab }: { tab: PanelTab }) {
  const Icon =
    tab.kind === 'file' ? fileKindIcon(tab.name) : PANEL_TAB_ICON[tab.kind];
  // eslint-disable-next-line react-hooks/static-components -- fileKindIcon only selects module-level icon components.
  return <Icon aria-hidden />;
}

/** The views of the conversation the menu «+» offers, in its order (UXRD FW-01); the palette lists the same ones. */
export function menuViews({
  chatTasks,
  documents,
  run,
  assistant,
}: Pick<PanelData, 'chatTasks' | 'documents' | 'run'> & {
  /** Whether the conversation is the user's own with the assistant. */
  assistant: boolean;
}): PanelTab[] {
  const views: PanelTab[] = [{ kind: 'schema' }, { kind: 'outline' }];
  if (assistant) views.unshift({ kind: 'activity', activityId: null });
  if (run === null && chatTasks.tabShown) views.push({ kind: 'tasks' });
  if ((documents.data?.documents.length ?? 0) > 0)
    views.push({ kind: 'documents' });
  if (run !== null) views.push({ kind: 'run' });
  // Every conversation has its files view (conversation-files DC-11) and, after it, the user's memory (EL-12).
  views.push({ kind: 'files' }, { kind: 'memory' });
  return views;
}

/** The tabs of the shipped plugins the user turned on and that have a screen: «+» offers them after the views. */
function pluginTabs(
  plugins: readonly PluginActions[],
  names: Readonly<Record<string, string>>,
): PanelTab[] {
  return plugins
    .filter((plugin) => plugin.enabled && plugin.tab)
    .map((plugin) => ({
      kind: 'app',
      appId: plugin.appId,
      name: pluginName(names, plugin),
    }));
}

/** A tab of a plugin that is turned off closes as soon as the list says so. */
function useCloseTurnedOff(plugins: readonly PluginActions[] | undefined) {
  const { panel } = useShellServices();
  useEffect(() => {
    const off = new Set(
      plugins
        ?.filter((plugin) => !plugin.enabled)
        .map((plugin) => plugin.appId),
    );
    for (const tab of panel.getState().tabs)
      if (tab.kind === 'app' && off.has(tab.appId)) panel.close(tabKey(tab));
  }, [panel, plugins]);
}

function tabPresentation(tab: PanelTab) {
  const { Label, Hint } = viewOf(tab);
  return {
    label: <Label tab={tab} />,
    hint: Hint && <Hint tab={tab} />,
    icon: <PillIcon tab={tab} />,
  };
}

export function PanelTabs({
  data,
  onHide,
}: {
  data: PanelData;
  onHide: () => void;
}) {
  const { panel, leaveGuard, editDrafts } = useShellServices();
  const keyboardInset = useKeyboardInset();
  const logger = useLogger();
  const focusBeside = useCallback(
    () => focusShellTarget('beside-composer', logger),
    [logger],
  );
  const { common } = useMessages();
  const assistant = useIsAssistant(data.threadId);
  const views = menuViews({ ...data, assistant });
  const plugins = data.plugins.data;
  useCloseTurnedOff(plugins);
  const closeTab = (key: string): void => {
    const close = (): void => {
      panel.close(key);
      editDrafts.dropCancelled(key);
      requestAnimationFrame(() => selectedPillElement()?.focus());
    };
    if (!isHeld(leaveGuard.getState(), key)) close();
    else
      void leaveGuard.confirmLeave(key).then((leave) => {
        if (leave) close();
      });
  };

  return (
    <PanelDataContext value={data}>
      <WorkspaceTabs
        panel={panel}
        views={[...views, ...pluginTabs(plugins ?? [], common.builtinNames)]}
        presentation={tabPresentation}
        onHide={onHide}
        close={closeTab}
        keyboardInset={keyboardInset}
        focusBeside={focusBeside}
      >
        {(tab, onClose) => {
          if (tab === null) return <OverviewTab data={data} views={views} />;
          const { Body } = viewOf(tab);
          return <Body tab={tab} onClose={onClose} />;
        }}
      </WorkspaceTabs>
    </PanelDataContext>
  );
}
