'use client';

import { useEffect, useRef, useState } from 'react';
import { Workflow, XIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type {
  AgentTasksView,
  Confirmation,
  ConversationTraining,
  RecordFocus,
  RecordKind,
  ThreadDocumentsView,
} from '@overture-os/contracts';
import {
  DocumentsTab,
  useThreadDocuments,
} from '@/features/chat/cards/notepad-document';
import {
  SessionTaskList,
  useAgentTasks,
} from '@/features/chat/cards/session-task-list';
import { DefinitionView } from '@/features/library/definition-view';
import { RecordLabel } from '@/features/library/record-label';
import { RunTab } from '@/features/library/run-tab';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useResource, type Resource } from '@/hooks/use-resource';
import { isApiRequestError } from '@/lib/api/api-request';
import {
  FeedProvider,
  useFeedSelector,
  useFeedStoreSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedState, FeedStore } from '@/features/chat/feed/feed-store';
import { recordCardOf, selectThreadId } from '@/features/chat/feed/to-feed';
import { formatListTime } from '@/i18n/formats';
import { libraryApi } from '@/features/library/library-api';
import {
  asideOf,
  type AsideChat,
  type SchemaTab,
} from '@/features/shell/workspace/workspace-store';
import { recordPath } from '@/lib/shell-route';
import { AsideChatTab } from './aside-chat';
import { workspaceNameKey } from './workspace-panel';
import { useShellServices } from '../shell-actions';
import { ShellLink } from '@/components/shell-link';

/** Skeleton rows of the loading state (UXRD DA-12: the header and six rows). */
const SKELETON_ROWS = ['w-11/12', 'w-2/3', 'w-5/6', 'w-1/2', 'w-3/4', 'w-2/5'];

const NO_DECISIONS: readonly Confirmation[] = [];

const LINK_CLASS =
  'text-foreground self-start rounded-sm text-sm leading-5 underline underline-offset-2';

/** The record the conversation last touched (KD-6); null off a conversation and while it touched none. */
const selectFocus = (state: FeedState): RecordFocus | null =>
  state.view?.kind === 'thread' ? state.view.focus : null;
const selectRoot = (state: FeedState): string | null =>
  state.view?.kind === 'thread' ? state.view.chat.rootAgentId : null;
const selectThread = (state: FeedState): string | null =>
  selectThreadId(state.view);
/** A test run's or a training's own conversation: its run, whose tab replaces "Diagram" and "Tasks" (KD-6). */
const selectRun = (state: FeedState): ConversationTraining =>
  state.view?.training?.isRoot === true ? state.view.training : null;

/** The conversation's own task list as the panel and its automatic open read it. */
export type ChatTasks = {
  /** The conversation's root; null off a conversation and before its first read. */
  rootAgentId: string | null;
  tasks: Resource<AgentTasksView>;
  /** The tab "Tasks" is there: it comes with the conversation's first task and stays (UXRD DA-12). */
  tabShown: boolean;
};

/**
 * The open conversation's task list — its root's list, read once for the shell and re-read on every live change of
 * the conversation (design-task-list.md, KD-5). `feed` is null where the panel is not offered.
 */
export function useChatTasks(feed: FeedStore | null): ChatTasks {
  const rootAgentId = useFeedStoreSelector(feed, selectRoot, null);
  const threadId = useFeedStoreSelector(feed, selectThread, null);
  const tasks = useAgentTasks(rootAgentId, threadId);
  // The root that has had a task in this visit: deleting every task does not take the tab away.
  const [listedRoot, setListedRoot] = useState<string | null>(null);
  const hasTasks = (tasks.data?.tasks.length ?? 0) > 0;
  if (hasTasks && rootAgentId !== null && listedRoot !== rootAgentId)
    setListedRoot(rootAgentId);
  return {
    rootAgentId,
    tasks,
    tabShown: rootAgentId !== null && (hasTasks || listedRoot === rootAgentId),
  };
}

/**
 * The content of the panel "Diagram" (deep-agents UXRD DA-12): its chrome row with the view pills and «×», and the
 * body — the record in focus drawn as a column and, once the conversation has a task, the tab "Tasks" with its own
 * list. Read-only; `feed` is the open conversation's store, null on `/` before its first message.
 */
export function SchemaPanel({
  feed,
  chatTasks,
  onClose,
}: {
  feed: FeedStore | null;
  chatTasks: ChatTasks;
  /** WS-03 «×». */
  onClose: () => void;
}) {
  return (
    <FeedProvider feed={feed}>
      <SchemaPanelContent chatTasks={chatTasks} onClose={onClose} />
    </FeedProvider>
  );
}

function SchemaPanelContent({
  chatTasks,
  onClose,
}: {
  chatTasks: ChatTasks;
  onClose: () => void;
}) {
  const { workspace } = useShellServices();
  const tab = useStore(workspace, (state) => state.tab);
  const focus = useFeedSelector(selectFocus, null);
  const threadId = useFeedSelector(selectThread, null);
  const documents = useThreadDocuments(threadId);
  const documentsShown = (documents.data?.documents.length ?? 0) > 0;
  const run = useFeedSelector(selectRun, null);
  const tasksShown = run === null && chatTasks.tabShown;
  // "Aside" is there only beside the conversation it was asked from (improvements KD-1).
  const aside = useStore(workspace, (state) => asideOf(state, threadId));

  // A tab this conversation does not have reads as its first one; a panel with one view shows its one pill.
  const shownTab =
    (tab === 'tasks' && !tasksShown) ||
    (tab === 'documents' && !documentsShown) ||
    (tab === 'aside' && aside === null) ||
    (tab === 'schema' && run !== null) ||
    (tab === 'run' && run === null)
      ? run === null
        ? 'schema'
        : 'run'
      : tab;
  return (
    <SchemaTabs
      run={run}
      tasks={tasksShown ? chatTasks.tasks : null}
      documents={documentsShown ? documents : null}
      aside={aside}
      threadId={threadId}
      tab={shownTab}
      onTab={(next) => workspace.setTab(next)}
      onClose={onClose}
      focus={focus}
    />
  );
}

type SchemaTabsProps = {
  /** The run of a test run's or a training's conversation: its tab comes first, and there is no "Diagram". */
  run: ConversationTraining;
  /** null — the conversation has no tab "Tasks". */
  tasks: Resource<AgentTasksView> | null;
  /** null — the conversation has no documents yet, so no tab "Documents". */
  documents: Resource<ThreadDocumentsView> | null;
  /** null — no side chat beside this conversation, so no tab "Aside". */
  aside: AsideChat | null;
  threadId: string | null;
  tab: SchemaTab;
  onTab: (tab: SchemaTab) => void;
  onClose: () => void;
  focus: RecordFocus | null;
};

/**
 * "Diagram" or "Test" / "Training", "Tasks · {N}" (MC-9) and "Documents · {n}" (self-learning UXRD DC-02):
 * "Tasks" and "Documents" show the conversation's own whatever record is in focus; "Aside", the last one, its side
 * chat (improvements UXRD IM-06), whose feed fills the panel's height and scrolls by itself. One `Tabs` root holds
 * the pills in the chrome row (KD-6, tab-pill) and the body below them.
 */
function SchemaTabs({
  run,
  tasks,
  documents,
  aside,
  threadId,
  tab,
  onTab,
  onClose,
  focus,
}: SchemaTabsProps) {
  const t = useTranslations('agents.tasks');
  const tDocuments = useTranslations('agents.documents');
  const tSchema = useTranslations('shell.schema');
  const tLibrary = useTranslations('library');
  const onAside = tab === 'aside';
  return (
    <Tabs
      value={tab}
      onValueChange={(value: SchemaTab) => onTab(value)}
      className="min-h-0 flex-1 gap-0"
    >
      <div className="flex h-(--chrome-height) shrink-0 items-center gap-2 px-3">
        <TabsList
          variant="pill"
          aria-label={tSchema(workspaceNameKey(run !== null, onAside))}
          className="min-w-0 flex-1"
        >
          {run === null ? (
            <TabsTrigger value="schema">
              <span>{tSchema('title')}</span>
            </TabsTrigger>
          ) : (
            <TabsTrigger value="run" data-run-tab="">
              <span>
                {tLibrary(run.testRun ? 'testRun.tab' : 'training.tab')}
              </span>
            </TabsTrigger>
          )}
          {tasks !== null && (
            <TabsTrigger value="tasks">
              <span>
                {t('tabs.tasks', { count: tasks.data?.tasks.length ?? 0 })}
              </span>
            </TabsTrigger>
          )}
          {documents !== null && (
            <TabsTrigger value="documents">
              <span>
                {tDocuments('tab', {
                  count: documents.data?.documents.length ?? 0,
                })}
              </span>
            </TabsTrigger>
          )}
          {aside !== null && (
            <TabsTrigger value="aside">
              <span>{tSchema('asideTab')}</span>
            </TabsTrigger>
          )}
        </TabsList>
        <TooltipIconButton
          tooltip={tSchema(
            onAside ? 'asideClose' : run !== null ? 'runClose' : 'close',
          )}
          size="icon-sm"
          className="text-subtle-foreground hover:text-muted-foreground size-7 p-0 touch:size-9 touch:[&_svg]:size-5"
          onClick={onClose}
        >
          <XIcon aria-hidden />
        </TooltipIconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
        {run === null ? (
          <TabsContent value="schema">
            <FocusSchema focus={focus} />
          </TabsContent>
        ) : (
          <TabsContent value="run">
            <RunTab run={run} />
          </TabsContent>
        )}
        {tasks !== null && (
          <TabsContent value="tasks">
            <SessionTaskList tasks={tasks} layout="panel" />
          </TabsContent>
        )}
        {documents !== null && (
          <TabsContent value="documents">
            <DocumentsTab threadId={threadId} documents={documents} />
          </TabsContent>
        )}
        {aside !== null && (
          <TabsContent value="aside" className="min-h-0">
            <AsideChatTab key={aside.branchId} aside={aside} />
          </TabsContent>
        )}
      </div>
    </Tabs>
  );
}

/** The empty state while the conversation touched no record, otherwise the record in focus. */
function FocusSchema({ focus }: { focus: RecordFocus | null }) {
  const t = useTranslations('shell.schema');
  if (focus === null) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <Workflow aria-hidden className="text-muted-foreground size-6" />
        <h3 className="text-foreground text-base leading-6 font-semibold">
          {t('emptyTitle')}
        </h3>
        <p className="text-muted-foreground max-w-xs text-sm leading-5">
          {t('emptyHint')}
        </p>
      </div>
    );
  }
  // A new key per record: nothing of one record's read carries over to the next.
  return <FocusRecord key={focus.recordId} focus={focus} />;
}

type KnownRecord = { kind: RecordKind; name: string };

/**
 * The record in focus, read by `GET /api/library/:id` and read again when the focus time changes (a new edit of
 * the same record, AC-28.2); the version on screen stays until the new one replaces it.
 */
function FocusRecord({ focus }: { focus: RecordFocus }) {
  const t = useTranslations('shell.schema');
  const tLibrary = useTranslations('library');
  const tCard = useTranslations('agents.recordCard');
  const format = useFormatter();
  const record = useResource(
    () => libraryApi.get(focus.recordId),
    focus.recordId,
    'library',
  );
  const { reload } = record;
  const readAt = useRef(focus.at);
  useEffect(() => {
    if (readAt.current === focus.at) return;
    readAt.current = focus.at;
    reload();
  }, [focus.at, reload]);

  // Name and kind for "was deleted or closed to you": the last read in this panel, else the conversation's last card.
  const decisions = useFeedSelector(
    (state) => state.view?.decisions ?? NO_DECISIONS,
    NO_DECISIONS,
  );
  const [lastRead, setLastRead] = useState<KnownRecord | null>(null);
  if (
    record.data !== undefined &&
    (lastRead?.name !== record.data.name || lastRead.kind !== record.data.kind)
  ) {
    setLastRead({ kind: record.data.kind, name: record.data.name });
  }

  if (record.status === 'loading') return <SchemaSkeleton />;
  if (record.status === 'error' || record.data === undefined) {
    const known = lastRead ?? knownFromCards(decisions, focus.recordId);
    if (
      isApiRequestError(record.error) &&
      record.error.kind === 'not_found' &&
      known !== null
    ) {
      return (
        <p className="text-muted-foreground py-6 text-center text-sm leading-5">
          {t('gone', known)}
        </p>
      );
    }
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-foreground text-sm leading-5">{t('loadError')}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const data = record.data;
  const changedHere = focus.action === 'created' || focus.action === 'changed';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <RecordLabel variant="row" summary={data} />
        <span className="text-muted-foreground text-xs leading-4 font-medium">
          {tLibrary('kind', { kind: data.kind })}
          {changedHere && (
            <>
              {' · '}
              {tCard(
                focus.action === 'created' ? 'created' : 'changedOutcome',
                { time: formatListTime(format, focus.at) },
              )}
            </>
          )}
        </span>
      </div>
      <DefinitionView
        definition={data}
        missingRights={data.missingRights}
        variant="schema"
      />
      <ShellLink href={recordPath(data.id)} className={LINK_CLASS}>
        {t('openInLibrary')}
      </ShellLink>
    </div>
  );
}

/** The record's name and kind on the conversation's latest card that names it; null when no card does. */
function knownFromCards(
  decisions: readonly Confirmation[],
  recordId: string,
): KnownRecord | null {
  const card = decisions
    .map(recordCardOf)
    .findLast(
      (candidate) => candidate !== null && candidate.recordId === recordId,
    );
  const shown = card?.next ?? card?.previous;
  return card == null || shown == null
    ? null
    : { kind: card.kind, name: shown.name };
}

function SchemaSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-3">
      <Skeleton className="h-5 w-1/2" />
      {SKELETON_ROWS.map((width) => (
        <Skeleton key={width} className={`h-4 ${width}`} />
      ))}
    </div>
  );
}
