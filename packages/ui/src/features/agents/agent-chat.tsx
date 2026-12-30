'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import {
  cliOf,
  describeApiError,
  isDeepAgentRun,
  selectAgent,
} from '@overture-os/client';
import type {
  AgentNode,
  AgentPageView,
  AgentTasksView,
  DeepAgentRunView,
} from '@overture-os/contracts';

import { useAppPlatform, useLogger } from '../../app-platform';
import { BRIEF_PARTS } from '../../decision-brief';
import { useShellServices } from '../../lib/shell/shell-services';
import { pageColumn } from '../../page-column';
import { SessionTaskList, useAgentTasks } from '../../session-task-list';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../tabs';
import type { Resource } from '../../use-resource';
import { cn } from '../../utils';
import {
  FeedRuntimeProvider,
  useFeed,
  useFeedSelector,
  useOpenAgent,
} from '../chat/feed/feed-context';
import { sendFromSeat, useFeedRuntime } from '../chat/feed/use-feed-runtime';
import type { ThreadComponents } from '../chat/thread/thread-context';
import { Thread } from '../chat/thread/thread.aui';

import { AgentMeta } from './agent-meta';
import { InheritedHistory } from './inherited-history';

type Brief = DeepAgentRunView['brief'];

/** An agent's chat has no welcome: an agent always starts with its task. */
const NoWelcome = () => null;

/** AV-02 and AV-05 above the first message of the feed. */
function AgentFeedHeader() {
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  if (agent === null) return null;
  return (
    <>
      <AgentMeta agent={agent} />
      {agent.forkedFrom !== null && (
        <InheritedHistory agentId={agent.agentId} />
      )}
    </>
  );
}

const BriefContext = createContext<Brief | null>(null);

/** AV-03: the deep agent's task as the three parts of its brief; an empty part is left out. */
function TaskBrief() {
  const brief = useContext(BriefContext);
  const t = useTranslations('agents.brief');
  if (brief === null) return null;
  return (
    <dl className="flex flex-col gap-2">
      {BRIEF_PARTS.filter((key) => brief[key].trim() !== '').map((key) => (
        <div key={key} className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground text-caption font-medium">
            {t(key)}
          </dt>
          <dd className="whitespace-pre-wrap">{brief[key]}</dd>
        </div>
      ))}
    </dl>
  );
}

const TasksContext = createContext<Resource<AgentTasksView> | null>(null);

const NO_CHILDREN: readonly AgentNode[] = [];

/**
 * DA-05 and DA-09: the deep agent's tasks and delegations in place of the feed on the tab "Tasks"; the composer
 * stays under it. "Waiting for you" of a delegation is its subagent's status among the agent's children.
 */
function TasksFeed() {
  const tasks = useContext(TasksContext);
  const openAgent = useOpenAgent();
  const children = useFeedSelector(
    (state) => state.view?.children ?? NO_CHILDREN,
    NO_CHILDREN,
  );
  const awaitingAgents = useMemo(
    () =>
      new Set(
        children
          .filter((child) => child.status === 'awaiting_confirmation')
          .map((child) => child.agentId),
      ),
    [children],
  );
  return tasks === null ? null : (
    <SessionTaskList
      tasks={tasks}
      layout="page"
      awaitingAgents={awaitingAgents}
      onOpenAgent={openAgent}
    />
  );
}

const COMPONENTS: ThreadComponents = {
  Welcome: NoWelcome,
  FeedHeader: AgentFeedHeader,
};
const BRIEF_COMPONENTS: ThreadComponents = { ...COMPONENTS, TaskBrief };
const TASKS_COMPONENTS: ThreadComponents = { ...COMPONENTS, Feed: TasksFeed };
const BRIEF_TASKS_COMPONENTS: ThreadComponents = {
  ...BRIEF_COMPONENTS,
  Feed: TasksFeed,
};

/** What the chat of a deep agent shows over its composer: the feed or the plan. */
export type AgentView = 'activity' | 'tasks';

/**
 * DA-04: only a deep agent's chat has the tab row "Activity" and "Tasks · {N}" under the header; it does not
 * scroll with the content. The list is read on open and on every live change of the agent's conversation, so the count
 * is live on both tabs.
 */
function DeepAgentTabs({
  agent,
  view,
  onView,
  children,
}: AgentChatProps & {
  agent: AgentPageView['agent'];
  children: ReactNode;
}) {
  const t = useTranslations('agents.tasks');
  const tasks = useAgentTasks(agent.agentId, agent.threadId);
  return (
    <TasksContext.Provider value={tasks}>
      <Tabs
        value={view}
        onValueChange={onView}
        className="@container h-full gap-0"
      >
        <div className={cn(pageColumn('narrow'), 'shrink-0 pt-2')}>
          <TabsList className="w-full @md:w-fit">
            <TabsTrigger value="activity">{t('tabs.activity')}</TabsTrigger>
            <TabsTrigger value="tasks">
              {t('tabs.tasks', { count: tasks.data?.tasks.length ?? 0 })}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value={view} className="min-h-0 flex-1">
          {children}
        </TabsContent>
      </Tabs>
    </TasksContext.Provider>
  );
}

/**
 * The deep agent's brief (`GET /agents/:id/run`), read once when the chat shows a deep agent; null for
 * any other agent, and when the read fails — 404 `RUN_NOT_FOUND` included — the task reads as text.
 */
function useDeepAgentBrief(
  agentId: string | null,
  deepAgent: boolean,
): Brief | null {
  const logger = useLogger();
  const { apiClient } = useShellServices();
  const [brief, setBrief] = useState<Brief | null>(null);
  // A remount under StrictMode keeps the ref: the run is still read once.
  const requested = useRef<string | null>(null);

  useEffect(() => {
    if (agentId === null || !deepAgent || requested.current === agentId) return;
    requested.current = agentId;
    apiClient.getRun(agentId).then(
      (run) => setBrief(run.brief),
      (error: unknown) => {
        logger.warn('deep agent run read failed', {
          ...describeApiError(error),
          agentId,
        });
      },
    );
  }, [apiClient, agentId, deepAgent, logger]);

  return deepAgent ? brief : null;
}

type AgentChatProps = {
  view: AgentView;
  onView: (view: AgentView) => void;
};

/**
 * An agent's chat under its `AgentFeedProvider`: the same `Thread` as a conversation on its own
 * `FeedRuntimeProvider` (KD-1), with the meta line, the inherited history, the task or brief and
 * the composer with the MC-12 placeholder; a deep agent's chat adds its tabs (deep-agents DA-04).
 */
export function AgentChat({
  agentId,
  view,
  onView,
}: AgentChatProps & { agentId: string }) {
  const feed = useFeed();
  if (feed === null)
    throw new Error('AgentChat must be used inside AgentFeedProvider');

  const { composerSeed, libraryIndex, slots } = useShellServices();
  const { cliOnComputer } = useAppPlatform();
  // A CLI's agent takes what its own conversation would: files and a model with each message.
  const withCli = useFeedSelector(({ view }) => cliOf(view) !== null, false);
  const runtime = useFeedRuntime(feed, slots.feedWidgets.tools, (text) =>
    sendFromSeat(feed, text, {
      composerSeed,
      target: agentId,
      computer: cliOnComputer,
    }),
  );
  const t = useTranslations('agents');
  // The record labels and "changed after the run" read the library list on every visit (KD-2).
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex, feed]);
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  const loaded = useFeedSelector((state) => state.loaded, false);
  const deepAgent = agent !== null && isDeepAgentRun(agent);
  const brief = useDeepAgentBrief(agent?.agentId ?? null, deepAgent);

  const components =
    deepAgent && view === 'tasks'
      ? brief === null
        ? TASKS_COMPONENTS
        : BRIEF_TASKS_COMPONENTS
      : brief === null
        ? COMPONENTS
        : BRIEF_COMPONENTS;
  const thread = (
    <FeedRuntimeProvider runtime={runtime}>
      <BriefContext.Provider value={brief}>
        <Thread
          components={components}
          historyPending={!loaded}
          seedTarget={withCli ? agentId : undefined}
          composerPlaceholder={t('composerPlaceholder', {
            status: agent?.status ?? 'working',
          })}
        />
      </BriefContext.Provider>
    </FeedRuntimeProvider>
  );
  if (agent === null || !deepAgent) return thread;
  return (
    <DeepAgentTabs agent={agent} view={view} onView={onView}>
      {thread}
    </DeepAgentTabs>
  );
}
