import { z } from 'zod';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { sourceKeyOf, type FeedSource } from './feed-source';

/** The panel's element id (WS-01): the target of HD-04 `aria-controls`. */
export const WORKSPACE_ID = 'workspace-panel';

const SourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('thread'), threadId: z.string() }),
  z.object({ kind: z.literal('agent'), agentId: z.string() }),
]) satisfies z.ZodType<FeedSource>;

/**
 * A tab of the conversation's panel (feed-widgets design-web.md, KD-2, «Вид вкладки»): a view of the conversation —
 * one tab per conversation — or an item, one tab per set of params. The params are the item's key and the name its
 * card or list showed, never its content (KD-4): the pill shows that name and reads nothing, and keeps it once the
 * item is gone (FW-03).
 */
const TabSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schema') }),
  /** The conversation's outline (history-organisation FR-13): the panel's conversation is its only param. */
  z.object({ kind: z.literal('outline') }),
  z.object({ kind: z.literal('tasks') }),
  z.object({ kind: z.literal('documents') }),
  /** The conversation's files (conversation-files KD-6): the panel's conversation is its only param. */
  z.object({ kind: z.literal('files') }),
  /** The user's own memory (chat-elements EL-12): shared by all conversations, so it has no param. */
  z.object({ kind: z.literal('memory') }),
  z.object({ kind: z.literal('run') }),
  /**
   * Another conversation of the user beside the one on screen (feed-widgets design-beside.md, KD-1): one per panel,
   * its key is its kind. No name: the pill reads the conversation's current title.
   */
  z.object({ kind: z.literal('beside'), threadId: z.string() }),
  z.object({
    kind: z.literal('document'),
    threadId: z.string(),
    documentId: z.number().int(),
    name: z.string(),
  }),
  /** A visualization block of an answer: its feed's source, the answer's `seq` and the block's offsets in its text. */
  z.object({
    kind: z.literal('visualization'),
    source: SourceSchema,
    seq: z.number().int(),
    start: z.number().int(),
    end: z.number().int(),
    name: z.string(),
  }),
  /**
   * The MCP App widget of a call (chat-forms KD-5): its feed's source and the call's `callId`; the widget's name for the
   * pill and its server for the pill's tooltip (mcp-app-frame.md, «Во вкладке панели»).
   */
  z.object({
    kind: z.literal('mcp_app'),
    source: SourceSchema,
    callId: z.string(),
    name: z.string(),
    server: z.string(),
  }),
  z.object({
    kind: z.literal('schedule'),
    scheduleId: z.string(),
    name: z.string(),
  }),
  /**
   * A conversation file (file-preview KD-4): the conversation it is read through and the name for the pill. One tab
   * per file, whichever feed or list opened it.
   */
  z.object({
    kind: z.literal('file'),
    fileId: z.string(),
    threadId: z.string(),
    name: z.string(),
  }),
  /** An app, always in its current version: only its id and name are kept. */
  z.object({
    kind: z.literal('app'),
    appId: z.string(),
    name: z.string(),
  }),
  /** A sub-agent's chat: one tab per agent, whichever feed, list or tab opened it. */
  z.object({
    kind: z.literal('agent'),
    agentId: z.string(),
    name: z.string(),
  }),
  /** A tracker task from its card in the feed (tracker-chat KD-5). */
  z.object({
    kind: z.literal('task'),
    taskId: z.string(),
    name: z.string(),
  }),
]);

export type PanelTab = z.infer<typeof TabSchema>;

export type PanelTabKind = PanelTab['kind'];

/** The views of the conversation: one tab each, a new open changes its params in place (AC-07.2, AC-07.3). */
const CONVERSATION_VIEWS: ReadonlySet<PanelTabKind> = new Set([
  'schema',
  'outline',
  'tasks',
  'documents',
  'files',
  'memory',
  'run',
  'beside',
]);

/** Two tabs match when their keys do: a view of the conversation by its kind, an item by its kind and params. */
export function tabKey(tab: PanelTab): string {
  if (CONVERSATION_VIEWS.has(tab.kind)) return tab.kind;
  switch (tab.kind) {
    case 'document':
      return `document:${tab.threadId}:${tab.documentId}`;
    case 'visualization':
      return `visualization:${sourceKeyOf(tab.source)}:${tab.seq}:${tab.start}:${tab.end}`;
    case 'mcp_app':
      return `mcp_app:${sourceKeyOf(tab.source)}:${tab.callId}`;
    case 'schedule':
      return `schedule:${tab.scheduleId}`;
    case 'task':
      return `task:${tab.taskId}`;
    case 'agent':
      return `agent:${tab.agentId}`;
    case 'app':
      return `app:${tab.appId}`;
    case 'file':
      return `file:${tab.fileId}`;
    default:
      return tab.kind;
  }
}

/**
 * «Сохранённые вкладки»: the tabs in order, the selected tab's key — null for the pinned Overview, which is never among
 * the tabs — and whether the panel is open.
 */
const SavedPanelSchema = z.object({
  tabs: z.array(TabSchema).readonly(),
  selected: z.string().nullable(),
  open: z.boolean(),
});

type SavedPanel = z.infer<typeof SavedPanelSchema>;

const EMPTY: SavedPanel = { tabs: [], selected: null, open: false };

/** One key per conversation (KD-3). */
export const panelStorageKey = (threadId: string): string =>
  `aos_panel_tabs:${threadId}`;

/** Selects the tab with the same key, or puts it at the end and selects it; the panel opens. */
function withTab(panel: SavedPanel, tab: PanelTab): SavedPanel {
  const key = tabKey(tab);
  const index = panel.tabs.findIndex((other) => tabKey(other) === key);
  const tabs =
    index === -1
      ? [...panel.tabs, tab]
      : panel.tabs.map((other, at) => (at === index ? tab : other));
  return { tabs, selected: key, open: true };
}

/**
 * Closes the tab; a selected one passes the selection to its right neighbour, else its left, else to Overview. The
 * panel stays as it is.
 */
function withoutTab(panel: SavedPanel, key: string): SavedPanel {
  const index = panel.tabs.findIndex((tab) => tabKey(tab) === key);
  if (index === -1) return panel;
  const tabs = panel.tabs.filter((_, at) => at !== index);
  if (panel.selected !== key) return { ...panel, tabs };
  const next = tabs[index] ?? tabs[index - 1];
  return {
    tabs,
    selected: next === undefined ? null : tabKey(next),
    open: panel.open,
  };
}

/**
 * The tab `step` places from the selected one, round Overview and then the tabs; a hidden panel opens on it.
 */
function withAdjacentTab(panel: SavedPanel, step: 1 | -1): SavedPanel {
  const round = [null, ...panel.tabs.map(tabKey)];
  const index = round.indexOf(panel.selected);
  const selected = round[(index + step + round.length) % round.length];
  return { tabs: panel.tabs, selected: selected ?? null, open: true };
}

/** A value that does not parse reads as an empty panel; a selection the tabs do not hold reads as Overview. */
function parseSavedPanel(raw: string | null): SavedPanel {
  if (raw === null) return EMPTY;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    // Not JSON: the same as a value the schema refuses (KD-3).
    return EMPTY;
  }
  const parsed = SavedPanelSchema.safeParse(json);
  if (!parsed.success) return EMPTY;
  const { tabs, selected, open } = parsed.data;
  const held = tabs.some((tab) => tabKey(tab) === selected);
  return { tabs, selected: held ? selected : null, open };
}

/**
 * Where an open from the screen asks focus to go (design-beside.md, KD-4): the selected pill (UXRD KD-7), or the beside
 * conversation's field after "Ask aside". The tab row and the shelf's first focus take the request once.
 */
export type PanelFocus = 'pill' | 'beside-composer';

type PanelState = SavedPanel & {
  /** The conversation on screen; null on `/` until its first message gives it an id. */
  threadId: string | null;
  /** The list item on screen: the same item getting an id is the same conversation (KD-3). */
  itemId: string | null;
  /** The focus an open from the screen asks for; null once taken. */
  focusPending: PanelFocus | null;
};

export type PanelStore = StoreApi<PanelState> & {
  /** The conversation on screen changed: its saved tabs come back, or a new conversation keeps its tabs under its new id. */
  showThread: (threadId: string | null, itemId: string) => void;
  /**
   * Opens `tab` in `threadId`'s panel, remembers `opener` for Esc on the tab row and asks for `focus`, the selected
   * pill by default, or by null leaves focus to the caller. A conversation not on screen gets the tab in its saved value only (KD-2).
   */
  open: (
    threadId: string | null,
    tab: PanelTab,
    opener?: HTMLElement | null,
    focus?: PanelFocus | null,
  ) => void;
  /**
   * Puts `tab`, selected, in the saved panel of a conversation not on screen and leaves that panel hidden: below 768 px
   * the conversation opens on its feed.
   */
  openHidden: (threadId: string, tab: PanelTab) => void;
  /** Selects the tab with the key, or Overview by null; a key the tabs do not hold changes nothing. */
  select: (key: string | null) => void;
  /** Alt+[ / Alt+]: the previous or next tab round Overview and the tabs, shown even from a hidden panel. */
  selectAdjacent: (step: 1 | -1) => void;
  /** Closes the tab and remembers it, for this browser tab only, for `reopenClosed`. */
  close: (key: string) => void;
  /** Whether the conversation on screen has a closed tab to reopen. */
  hasClosedTab: () => boolean;
  /** Reopens the conversation's last closed tab, or selects the open tab with its key, params unchanged. */
  reopenClosed: () => void;
  /** Opens or hides the panel of the conversation on screen; the tabs stay. */
  toggle: () => void;
  /** The button that opened the tab in this tab session, while it is still in the page. */
  openerOf: (key: string) => HTMLElement | null;
};

/** Whether focus is anywhere in the panel. */
export const isFocusInPanel = (): boolean =>
  document.getElementById(WORKSPACE_ID)?.contains(document.activeElement) ??
  false;

type PanelLogger = {
  warn(message: string, fields: Record<string, unknown>): void;
};

/**
 * The panel of the conversation on screen (feed-widgets KD-2, KD-3; shell-store pattern, «Исключение»): its tabs, the
 * selected one and whether it is open, written whole to the conversation's key of `storage` after every change and
 * read when the conversation on screen changes. The Next server never reads it: the state starts empty.
 */
export function createPanelStore({
  logger,
  storage,
}: {
  logger: PanelLogger;
  /** Read at each use: the browser may refuse access, and the Next server has none. */
  storage: () => Pick<Storage, 'getItem' | 'setItem'>;
}): PanelStore {
  const store = createStore<PanelState>()(() => ({
    ...EMPTY,
    threadId: null,
    itemId: null,
    focusPending: null,
  }));
  const openers = new Map<string, HTMLElement>();
  /** The closed tabs of each conversation, the last closed at the end; never saved, so a reload forgets them. */
  const closed = new Map<string, readonly PanelTab[]>();

  const read = (threadId: string): SavedPanel => {
    try {
      return parseSavedPanel(storage().getItem(panelStorageKey(threadId)));
    } catch (error) {
      logger.warn('[shell] panel tabs unreadable', {
        threadId,
        error: String(error),
      });
      return EMPTY;
    }
  };

  const write = (threadId: string, panel: SavedPanel): void => {
    const value: SavedPanel = {
      tabs: panel.tabs,
      selected: panel.selected,
      open: panel.open,
    };
    try {
      storage().setItem(panelStorageKey(threadId), JSON.stringify(value));
    } catch (error) {
      // A full or blocked storage: the panel keeps working for this tab session.
      logger.warn('[shell] panel tabs not saved', {
        threadId,
        error: String(error),
      });
    }
  };

  /** Applies a change to the panel on screen and saves it under the conversation's key. */
  const change = (next: (panel: SavedPanel) => SavedPanel): void => {
    const state = store.getState();
    const panel = next(state);
    store.setState({
      tabs: panel.tabs,
      selected: panel.selected,
      open: panel.open,
    });
    if (state.threadId !== null) write(state.threadId, panel);
  };

  const openerKey = (threadId: string | null, key: string): string =>
    `${threadId ?? ''}|${key}`;

  const open = (
    threadId: string | null,
    tab: PanelTab,
    opener?: HTMLElement | null,
    focus: PanelFocus | null = 'pill',
  ): void => {
    const key = tabKey(tab);
    if (opener != null) openers.set(openerKey(threadId, key), opener);
    const state = store.getState();
    if (threadId !== state.threadId) {
      if (threadId !== null) write(threadId, withTab(read(threadId), tab));
      return;
    }
    change((panel) => withTab(panel, tab));
    store.setState({ focusPending: focus });
  };

  return Object.assign(store, {
    showThread: (threadId: string | null, itemId: string): void => {
      const state = store.getState();
      if (state.threadId === threadId && state.itemId === itemId) return;
      // A conversation started on `/` got its id: it keeps its tabs and saves them under it.
      if (
        state.itemId === itemId &&
        state.threadId === null &&
        threadId !== null
      ) {
        store.setState({ threadId });
        write(threadId, state);
        return;
      }
      store.setState({
        ...(threadId === null ? EMPTY : read(threadId)),
        threadId,
        itemId,
      });
    },
    open,
    openHidden: (threadId: string, tab: PanelTab): void =>
      write(threadId, { ...withTab(read(threadId), tab), open: false }),
    select: (key: string | null): void =>
      change((panel) =>
        key === null || panel.tabs.some((tab) => tabKey(tab) === key)
          ? { ...panel, selected: key }
          : panel,
      ),
    selectAdjacent: (step: 1 | -1): void =>
      change((panel) => withAdjacentTab(panel, step)),
    close: (key: string): void => {
      const { threadId, tabs } = store.getState();
      const tab = tabs.find((candidate) => tabKey(candidate) === key);
      if (threadId !== null && tab !== undefined)
        closed.set(threadId, [...(closed.get(threadId) ?? []), tab]);
      change((panel) => withoutTab(panel, key));
    },
    hasClosedTab: (): boolean => {
      const { threadId } = store.getState();
      return threadId !== null && (closed.get(threadId)?.length ?? 0) > 0;
    },
    reopenClosed: (): void => {
      const { threadId, tabs } = store.getState();
      const stack = threadId === null ? undefined : closed.get(threadId);
      const tab = stack?.at(-1);
      if (threadId === null || stack === undefined || tab === undefined) return;
      closed.set(threadId, stack.slice(0, -1));
      const key = tabKey(tab);
      // The open tab keeps its params: a beside conversation opened since is not swapped for the closed one.
      if (tabs.some((other) => tabKey(other) === key)) {
        change((panel) => ({ ...panel, selected: key, open: true }));
        return;
      }
      open(threadId, tab);
    },
    toggle: (): void => change((panel) => ({ ...panel, open: !panel.open })),
    openerOf: (key: string): HTMLElement | null => {
      const opener = openers.get(openerKey(store.getState().threadId, key));
      return opener?.isConnected === true ? opener : null;
    },
  });
}

/** The beside conversation's tab of the conversation on screen; null without one. */
export function besideTabOf(
  state: PanelState,
): Extract<PanelTab, { kind: 'beside' }> | null {
  const tab = state.tabs.find((candidate) => candidate.kind === 'beside');
  return tab?.kind === 'beside' ? tab : null;
}

/** The selected tab; null when Overview is selected. */
export function selectedTabOf(state: PanelState): PanelTab | null {
  return state.tabs.find((tab) => tabKey(tab) === state.selected) ?? null;
}
