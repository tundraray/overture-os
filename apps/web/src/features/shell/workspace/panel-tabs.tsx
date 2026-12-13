'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FC,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  AppWindow,
  BookMarked,
  ChartColumn,
  ClockIcon,
  FileText,
  Files,
  FlaskConical,
  FolderOpen,
  ListTodo,
  PlusIcon,
  TableOfContents,
  Workflow,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type {
  ConversationTraining,
  ThreadDocumentsView,
} from '@overture-os/contracts';
import {
  DocumentTab,
  DocumentsTab,
} from '@/features/chat/cards/notepad-document';
import { SessionTaskList } from '@/components/session-task-list';
import { fileKindIcon } from '@/features/chat/conversation-file';
import { FileTab } from '@/features/chat/file-tab';
import { FilesTab } from '@/features/chat/files-tab';
import { McpAppTab } from '@/features/chat/mcp-app/mcp-app-tab';
import { ScheduleTab } from '@/features/schedules/schedule-card';
import { TaskTab } from '@/features/tracker/task-card';
import { VisualizationTab } from '@/features/chat/inline-vis/visualization-tab';
import { RunTab } from '@/features/training/run-tab';
import { MyMemoryTable } from '@/features/account/my-memory-table';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { Resource } from '@/hooks/use-resource';
import { cn } from '@/lib/utils';
import { focusShellTarget } from '@/lib/focus';
import { isHeld } from '@/lib/shell/leave-guard';
import { TRACKER_ICON } from '@/features/tracker/task-card';
import { useShellServices } from '@/lib/shell/shell-services';
import { MENTION_KIND_ICON } from '@/features/chat/thread/mention-pill';
import { BesideName, BesideTabBody } from './beside-tab';
import { OutlineTab } from './outline-tab';
import {
  selectedTabOf,
  tabKey,
  type PanelTab,
  type PanelTabKind,
} from '@/lib/shell/panel-store';
import type { ChatTasks } from '@/lib/shell/chat-tasks';
import { FocusSchema } from './schema-panel';
import { selectedPillElement, toggleElement } from './workspace-panel';

/** What the tabs of the conversation on screen read besides their params. */
export type PanelData = {
  threadId: string | null;
  chatTasks: ChatTasks;
  documents: Resource<ThreadDocumentsView>;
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
 * A kind of tab (feed-widgets design-web.md, «Вид вкладки»): its icon, the pill's name and the body; `Hint` — what the
 * pill's tooltip always shows, where the name alone does not say it (a widget's server).
 */
type TabView<K extends PanelTabKind> = {
  Icon: LucideIcon;
  Label: FC<{ tab: TabOf<K> }>;
  Hint?: FC<{ tab: TabOf<K> }>;
  Body: FC<BodyProps<TabOf<K>>>;
};

/** One shape for any tab: every entry takes at least its own tab, so any entry fits it. */
type AnyTabView = {
  Icon: LucideIcon;
  Label: FC<{ tab: PanelTab }>;
  Hint?: FC<{ tab: PanelTab }>;
  Body: FC<BodyProps<PanelTab>>;
};

/** The name of a view of the conversation, without a count (UXRD FW-01). */
function ViewName({
  view,
}: {
  view: 'schema' | 'outline' | 'tasks' | 'documents' | 'files' | 'memory';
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
    Icon: Workflow,
    Label: () => <ViewName view="schema" />,
    Body: function SchemaBody() {
      return <FocusSchema focus={usePanelData().focus} />;
    },
  },
  outline: {
    Icon: TableOfContents,
    Label: () => <ViewName view="outline" />,
    Body: function OutlineBody() {
      return <OutlineTab threadId={usePanelData().threadId} />;
    },
  },
  tasks: {
    Icon: ListTodo,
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
    Icon: Files,
    Label: () => <ViewName view="documents" />,
    Body: function DocumentsBody() {
      const { threadId, documents } = usePanelData();
      return <DocumentsTab threadId={threadId} documents={documents} />;
    },
  },
  files: {
    Icon: FolderOpen,
    Label: () => <ViewName view="files" />,
    Body: function FilesBody() {
      return <FilesTab threadId={usePanelData().threadId} />;
    },
  },
  memory: {
    Icon: BookMarked,
    Label: () => <ViewName view="memory" />,
    Body: MemoryBody,
  },
  run: {
    Icon: FlaskConical,
    Label: RunName,
    Body: function RunBody() {
      const { run, threadId } = usePanelData();
      return run === null || threadId === null ? null : (
        <RunTab run={run} threadId={threadId} />
      );
    },
  },
  beside: {
    // The conversation's icon, as in a mention (tab-pill, Anatomy).
    Icon: MENTION_KIND_ICON.conversation,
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
  document: {
    Icon: FileText,
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      <DocumentTab
        threadId={tab.threadId}
        documentId={tab.documentId}
        draftKey={tabKey(tab)}
        onClose={onClose}
      />
    ),
  },
  visualization: {
    Icon: ChartColumn,
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      <VisualizationTab visualization={tab} onClose={onClose} />
    ),
  },
  mcp_app: {
    Icon: AppWindow,
    Label: ItemName,
    // The server's name is in the pill's tooltip (mcp-app-frame.md, «Во вкладке панели»).
    Hint: ({ tab }) => `${tab.name} · ${tab.server}`,
    Body: ({ tab, onClose }) => (
      // Another call's tab loads its own page.
      <McpAppTab key={tabKey(tab)} app={tab} onClose={onClose} />
    ),
  },
  schedule: {
    Icon: ClockIcon,
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      <ScheduleTab scheduleId={tab.scheduleId} onClose={onClose} />
    ),
  },
  file: {
    // The pill shows the file's own kind icon (PillIcon); this one stands for the kind.
    Icon: FileText,
    Label: ItemName,
    Body: ({ tab, onClose }) => (
      // Another file's tab starts a fresh read and a fresh image state.
      <FileTab key={tab.fileId} tab={tab} onClose={onClose} />
    ),
  },
  task: {
    Icon: TRACKER_ICON,
    Label: ItemName,
    Body: function TaskTabBody({ tab, onClose }) {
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
  const Icon = tab.kind === 'file' ? fileKindIcon(tab.name) : viewOf(tab).Icon;
  // eslint-disable-next-line react-hooks/static-components -- fileKindIcon only selects module-level icon components.
  return <Icon aria-hidden />;
}

/** The views of the conversation the menu «+» offers, in its order (UXRD FW-01); the palette lists the same ones. */
export function menuViews({
  chatTasks,
  documents,
  run,
}: Pick<PanelData, 'chatTasks' | 'documents' | 'run'>): PanelTab[] {
  const views: PanelTab[] = [{ kind: 'schema' }, { kind: 'outline' }];
  if (run === null && chatTasks.tabShown) views.push({ kind: 'tasks' });
  if ((documents.data?.documents.length ?? 0) > 0)
    views.push({ kind: 'documents' });
  if (run !== null) views.push({ kind: 'run' });
  // Every conversation has its files view (conversation-files DC-11) and, after it, the user's memory (EL-12).
  views.push({ kind: 'files' }, { kind: 'memory' });
  return views;
}

const pillSelector = (key: string): string =>
  `[data-panel-pill="${CSS.escape(key)}"]`;

/**
 * The panel's content (feed-widgets UXRD FW-01, FW-02; tab-pill): the row of pills with «+» and «×» in the chrome
 * row, and the selected tab's body — or the empty panel's one line.
 */
export function PanelTabs({
  data,
  onHide,
}: {
  data: PanelData;
  /** «×» of the panel and Esc below 1024 px. */
  onHide: () => void;
}) {
  const t = useTranslations('shell.panel');
  const { panel, leaveGuard } = useShellServices();
  const tabs = useStore(panel, (state) => state.tabs);
  const selected = useStore(panel, selectedTabOf);
  const focusPending = useStore(panel, (state) => state.focusPending);
  const hintId = useId();

  // An open from the feed or the menu puts focus on the selected pill (UXRD KD-7); "Ask aside" in the beside
  // conversation's field, which appears with its tab's body (design-beside.md, KD-4).
  useEffect(() => {
    if (focusPending === null) return;
    panel.setState({ focusPending: null });
    if (focusPending === 'beside-composer') focusShellTarget('beside-composer');
    else selectedPillElement()?.focus();
  }, [focusPending, panel, selected]);

  // Esc on the row goes back to the button that opened the selected tab, else to the panel button (Accessibility).
  const backFromRow = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    const key = panel.getState().selected;
    const target =
      (key === null ? null : panel.openerOf(key)) ?? toggleElement();
    target?.focus();
  };

  // «×», Delete on a pill and "Close tab" of a gone item: a tab with an unsaved edit asks first (document-coediting
  // KD-2); focus goes to the pill now selected, or to the panel button.
  const closeTab = (key: string): void => {
    const close = (): void => {
      panel.close(key);
      const next = panel.getState().selected;
      requestAnimationFrame(() => {
        const pill =
          next === null
            ? null
            : document.querySelector<HTMLElement>(pillSelector(next));
        (pill ?? toggleElement())?.focus();
      });
    };
    if (!isHeld(leaveGuard.getState(), key)) close();
    else
      void leaveGuard.confirmLeave(key).then((leave) => {
        if (leave) close();
      });
  };

  const closeByKey = (event: KeyboardEvent<HTMLElement>, key: string): void => {
    if (event.key !== 'Delete') return;
    event.preventDefault();
    closeTab(key);
  };

  const selectedKey = selected === null ? null : tabKey(selected);
  const { listRef, fade } = useSelectedInView(selectedKey, tabs);
  return (
    <PanelDataContext value={data}>
      <Tabs
        value={selectedKey}
        onValueChange={(value: string) => panel.select(value)}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="flex h-(--chrome-height) shrink-0 items-center gap-1 px-3">
          <span id={hintId} hidden>
            {t('tabHint')}
          </span>
          <TabsList
            ref={listRef}
            variant="pill"
            aria-label={t('tabList')}
            onKeyDown={backFromRow}
            className="min-w-0 flex-1"
            style={fadeStyle(fade)}
          >
            {tabs.map((tab) => {
              const key = tabKey(tab);
              return (
                <Pill
                  key={key}
                  tab={tab}
                  tabKeyValue={key}
                  hintId={hintId}
                  onKeyDown={(event) => closeByKey(event, key)}
                  onClose={() => closeTab(key)}
                />
              );
            })}
          </TabsList>
          <ViewMenu data={data} />
          <TooltipIconButton
            tooltip={t('hide')}
            size="icon-sm"
            className="text-subtle-foreground hover:text-muted-foreground size-7 p-0 touch:size-7"
            onClick={onHide}
          >
            <XIcon aria-hidden />
          </TooltipIconButton>
        </div>
        {selected === null || selectedKey === null ? (
          <p className="text-muted-foreground flex flex-1 items-center justify-center p-6 text-center text-body">
            {t('empty')}
          </p>
        ) : (
          <TabsContent
            value={selectedKey}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
          >
            <SelectedBody
              tab={selected}
              onClose={() => closeTab(selectedKey)}
            />
          </TabsContent>
        )}
      </Tabs>
    </PanelDataContext>
  );
}

/** The width of the fade at a clipped edge of the row (tab-pill, «Ряд»). */
const FADE_PX = 24;

type Fade = { start: boolean; end: boolean };

/** Fades the clipped edges only: a row that fits, or its scrolled-to end, stays sharp. */
function fadeStyle({ start, end }: Fade): CSSProperties | undefined {
  if (!start && !end) return undefined;
  const from = start ? 'transparent' : 'black';
  const to = end ? 'transparent' : 'black';
  const mask = `linear-gradient(to right, ${from} 0, black ${start ? FADE_PX : 0}px, black calc(100% - ${end ? FADE_PX : 0}px), ${to} 100%)`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Keeps the selected pill whole in view of the row (tab-pill: the selected pill is always scrolled fully into view)
 * whenever the selection or a width changes — a pill's name arriving after a reload widens it — and says which
 * edges are clipped.
 */
function useSelectedInView(
  selectedKey: string | null,
  tabs: readonly PanelTab[],
): { listRef: RefObject<HTMLDivElement | null>; fade: Fade } {
  const listRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<Fade>({ start: false, end: false });

  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const measureFade = (): void => {
      const start = list.scrollLeft > 0;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setFade((current) =>
        current.start === start && current.end === end
          ? current
          : { start, end },
      );
    };
    const reveal = (): void => {
      const pill =
        selectedKey === null
          ? null
          : list
              .querySelector<HTMLElement>(pillSelector(selectedKey))
              ?.closest<HTMLElement>('[data-pill-wrapper]');
      if (pill != null) {
        const row = list.getBoundingClientRect();
        const box = pill.getBoundingClientRect();
        // Clear of the fade; at the row's own ends the scroll stops by itself.
        const left = row.left + FADE_PX;
        const right = row.right - FADE_PX;
        if (box.left < left) list.scrollLeft -= left - box.left;
        else if (box.right > right) list.scrollLeft += box.right - right;
      }
      measureFade();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const child of Array.from(list.children)) observer.observe(child);
    list.addEventListener('scroll', measureFade, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', measureFade);
    };
  }, [selectedKey, tabs]);

  return { listRef, fade };
}

/**
 * One pill (tab-pill, Anatomy): the tab with the view's icon and name, and the pointer-only «×» beside it in a shared
 * wrapper, since a button cannot hold a button. A cut name shows whole in a tooltip below.
 */
function Pill({
  tab,
  tabKeyValue,
  hintId,
  onKeyDown,
  onClose,
}: {
  tab: PanelTab;
  tabKeyValue: string;
  hintId: string;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onClose: () => void;
}) {
  const { Label, Hint } = viewOf(tab);
  const nameRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  // The name arrives after its first read and may cross the 160 px limit: measured on every change of its text or size.
  useLayoutEffect(() => {
    const name = nameRef.current;
    if (name === null) return;
    const measure = (): void =>
      setTruncated(name.scrollWidth > name.clientWidth);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(name);
    const rewritten = new MutationObserver(measure);
    rewritten.observe(name, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    return () => {
      resized.disconnect();
      rewritten.disconnect();
    };
  }, []);
  return (
    <div
      data-pill-wrapper=""
      className="group/pill text-muted-foreground hover:bg-state-hover has-data-active:bg-state-active has-data-active:text-foreground flex h-7 shrink-0 items-center rounded-md pr-1"
    >
      <Tooltip disabled={!truncated && Hint === undefined}>
        <TooltipTrigger
          render={
            <TabsTrigger
              value={tabKeyValue}
              data-panel-pill={tabKeyValue}
              aria-describedby={hintId}
              onKeyDown={onKeyDown}
            />
          }
        >
          <PillIcon tab={tab} />
          <span ref={nameRef}>
            <Label tab={tab} />
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {Hint === undefined ? <Label tab={tab} /> : <Hint tab={tab} />}
        </TooltipContent>
      </Tooltip>
      {/* Pointer only: the keyboard closes a tab with Delete (tab-pill, Accessibility). */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className="text-subtle-foreground hover:bg-state-hover hover:text-foreground flex size-4 shrink-0 items-center justify-center rounded-sm"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

function SelectedBody({ tab, onClose }: BodyProps<PanelTab>) {
  const { Body } = viewOf(tab);
  return <Body tab={tab} onClose={onClose} />;
}

/** «+» (MC-3): the conversation's views; an open view is selected, another opens at the end of the row. */
function ViewMenu({ data }: { data: PanelData }) {
  const t = useTranslations('shell.panel');
  const { panel } = useShellServices();
  const chosen = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu onOpenChange={(open) => open && (chosen.current = false)}>
      <DropdownMenuTrigger
        ref={trigger}
        aria-label={t('addView')}
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
          // One size on any pointer (tab-pill, Variants & Sizes): over the button's own touch size.
          'text-subtle-foreground hover:text-muted-foreground data-popup-open:bg-state-active size-7 shrink-0 p-0 touch:size-7',
        )}
      >
        <PlusIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label={t('addView')}
        // After a choice focus goes to the selected pill; Esc returns it to «+».
        finalFocus={() =>
          chosen.current ? (selectedPillElement() ?? true) : true
        }
      >
        {menuViews(data).map((view) => {
          const { Icon, Label } = viewOf(view);
          return (
            <DropdownMenuItem
              key={view.kind}
              onClick={() => {
                chosen.current = true;
                // «+» is the opener Esc on the row goes back to: the item leaves with the menu.
                panel.open(data.threadId, view, trigger.current);
              }}
            >
              <Icon aria-hidden className="size-3.5" />
              <Label tab={view} />
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
