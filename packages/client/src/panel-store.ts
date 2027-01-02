import { z } from 'zod';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { Screen } from '@overture-os/contracts';

import { NEW_THREAD_TARGET, type SeedTarget } from './composer-seed';
import type { CurrentUserStore } from './current-user';
import { sourceKeyOf, type FeedSource } from './feed-source';
import { isNewChatTarget } from './new-chat-target';

/** The panel's element id: the target of the panel button's `aria-controls`. */
export const WORKSPACE_ID = 'workspace-panel';

const SourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('thread'), threadId: z.string() }),
  z.object({ kind: z.literal('agent'), agentId: z.string() }),
]) satisfies z.ZodType<FeedSource>;

/**
 * A tab of the conversation's panel: a view of the conversation — one tab per conversation — or an item, one tab per
 * set of params. The params are the item's key and the name its card or list showed, never its content: the pill shows
 * that name and reads nothing, and keeps it once the item is gone.
 */
const TabSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schema') }),
  /** The conversation's outline: the panel's conversation is its only param. */
  z.object({ kind: z.literal('outline') }),
  z.object({ kind: z.literal('tasks') }),
  z.object({ kind: z.literal('documents') }),
  /** The conversation's files: the panel's conversation is its only param. */
  z.object({ kind: z.literal('files') }),
  /** The user's own memory: shared by all conversations, so it has no param. */
  z.object({ kind: z.literal('memory') }),
  z.object({ kind: z.literal('run') }),
  /** What the assistant works on, in its own conversation only: the list, or one activity by its id. */
  z.object({ kind: z.literal('activity'), activityId: z.string().nullable() }),
  /**
   * Another conversation of the user beside the one on screen: one per panel, its key is its kind. No name: the pill
   * reads the conversation's current title.
   */
  z.object({ kind: z.literal('beside'), threadId: z.string() }),
  /** A document by its number alone: a colleague's one names no conversation. */
  z.object({
    kind: z.literal('document'),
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
   * The MCP App widget of a call: its feed's source and the call's `callId`; the widget's name for the pill and its
   * server for the pill's tooltip.
   */
  z.object({
    kind: z.literal('mcp_app'),
    source: SourceSchema,
    callId: z.string(),
    name: z.string(),
    server: z.string(),
  }),
  /**
   * A conversation file: the conversation it is read through and the name for the pill. One tab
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
  /** A task opened from the overview. */
  z.object({
    kind: z.literal('task'),
    taskId: z.string(),
    name: z.string(),
  }),
]);

export type PanelTab = z.infer<typeof TabSchema>;

export type PanelTabKind = PanelTab['kind'];

/** Two tabs match when their keys do: a view of the conversation by its kind, an item by its kind and params. */
export function tabKey(tab: PanelTab): string {
  switch (tab.kind) {
    case 'document':
      return `document:${tab.documentId}`;
    case 'visualization':
      return `visualization:${sourceKeyOf(tab.source)}:${tab.seq}:${tab.start}:${tab.end}`;
    case 'mcp_app':
      return `mcp_app:${sourceKeyOf(tab.source)}:${tab.callId}`;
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
 * Saved tabs: the tabs in order, the selected tab's key — null for the pinned Overview, which is never among
 * the tabs — and whether the panel is open.
 */
const SavedPanelSchema = z.object({
  tabs: z.array(TabSchema).readonly(),
  selected: z.string().nullable(),
  open: z.boolean(),
});

type SavedPanel = z.infer<typeof SavedPanelSchema>;

const EMPTY: SavedPanel = { tabs: [], selected: null, open: false };

const STORAGE_PREFIX = 'aos_panel_tabs:';

/** One key per employee and conversation: the next employee of the browser does not get the tabs. */
const panelStorageKey = (userId: string, threadId: string): string =>
  `${STORAGE_PREFIX}${userId}:${threadId}`;

/** The tabs of `moved` join those opened in `panel` meanwhile, which stay as they are. */
function joined(panel: SavedPanel, moved: SavedPanel): SavedPanel {
  const keys = new Set(panel.tabs.map(tabKey));
  return {
    tabs: [
      ...panel.tabs,
      ...moved.tabs.filter((tab) => !keys.has(tabKey(tab))),
    ],
    selected: panel.tabs.length > 0 ? panel.selected : moved.selected,
    open: panel.open || moved.open,
  };
}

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
    // Not JSON: the same as a value the schema refuses.
    return EMPTY;
  }

  const parsed = SavedPanelSchema.safeParse(json);
  if (!parsed.success) return EMPTY;

  const { tabs, selected, open } = parsed.data;
  const held = tabs.some((tab) => tabKey(tab) === selected);
  return { tabs, selected: held ? selected : null, open };
}

/**
 * Where an open from the screen asks focus to go: the selected pill, or the beside
 * conversation's field after "Ask aside". The tab row and the shelf's first focus take the request once.
 */
export type PanelFocus = 'pill' | 'beside-composer';

/** A document as its tab shows it; `version` is null for a user who sees only the current text. */
export type ShownDocument = { title: string; version: number | null };

/** An activity of the assistant as its tab shows it. */
type ShownActivity = { activityId: string; title: string };

type PanelState = SavedPanel & {
  /** The document of the selected tab as it was last on screen; null until it is read, and once it is gone. */
  shownDocument: (ShownDocument & { documentId: number }) | null;
  /** The activity last read in the selected tab; null until it is read, and once it is gone. */
  shownActivity: ShownActivity | null;
  /**
   * Whether the selected tab's document, file or activity goes with a message: `offered` since the tab was chosen or seen,
   * `unseen` while the panel has been hidden since its place opened, `dismissed` until the next choice of a tab.
   */
  material: 'offered' | 'unseen' | 'dismissed';
  /** The conversation or the new chat on screen. */
  place: SeedTarget;
  /** Changes with each place shown, and stays when a new chat becomes its conversation: a tab keeps its view by it. */
  visit: number;
  /** The conversation on screen; null in a new chat until its first message creates one. */
  threadId: string | null;
  /** The focus an open from the screen asks for; null once taken. */
  focusPending: PanelFocus | null;
};

export type PanelStore = StoreApi<PanelState> & {
  /** The conversation or new chat on screen changed: its tabs come back. A new chat's tabs live in memory only. */
  show: (place: SeedTarget) => void;
  /** The tabs of `from` go to `to`: a new chat became a conversation, or the conversation was removed with its first message. */
  move: (from: SeedTarget, to: SeedTarget) => void;
  /**
   * Opens `tab` in `threadId`'s panel, remembers `opener` for Esc on the tab row and asks for `focus`, the selected
   * pill by default, or by null leaves focus to the caller. A conversation not on screen gets the tab in its saved
   * value only.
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
  /** The document's tab in `place` shows this now; null — the document is gone. */
  showDocument: (
    place: SeedTarget,
    documentId: number,
    shown: ShownDocument | null,
  ) => void;
  /** The activity's tab shows this now; null — the activity is gone. */
  showActivity: (shown: ShownActivity | null) => void;
  /** The open document, file or activity does not go with a message until the next choice of a tab. */
  dismissMaterial: () => void;
  /** The tabs of any place, on screen or saved. */
  tabsOf: (place: SeedTarget) => readonly PanelTab[];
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
 * The panel of the conversation on screen: its tabs, the selected one and whether it is open, written whole to the
 * conversation's key of `storage` after every change and read when the conversation on screen changes. The Next server
 * never reads it: the state starts empty.
 */
export function createPanelStore({
  logger,
  storage,
  currentUser,
}: {
  logger: PanelLogger;
  /** Read at each use: the browser may refuse access, and the Next server has none. */
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  currentUser: Pick<CurrentUserStore, 'getState' | 'subscribe'>;
}): PanelStore {
  const store = createStore<PanelState>()(() => ({
    ...EMPTY,
    place: NEW_THREAD_TARGET,
    visit: 0,
    threadId: null,
    focusPending: null,
    shownDocument: null,
    shownActivity: null,
    material: 'unseen',
  }));

  const openers = new Map<string, HTMLElement>();
  /** The closed tabs of each place, the last closed at the end; never saved, so a reload forgets them. */
  const closed = new Map<SeedTarget, readonly PanelTab[]>();
  const newChats = new Map<SeedTarget, SavedPanel>();

  const read = (place: SeedTarget): SavedPanel => {
    if (isNewChatTarget(place)) return newChats.get(place) ?? EMPTY;

    const { user } = currentUser.getState();
    if (user === null) return EMPTY;

    try {
      return parseSavedPanel(
        storage().getItem(panelStorageKey(user.id, place)),
      );
    } catch (error) {
      logger.warn('[shell] panel tabs unreadable', {
        threadId: place,
        error: String(error),
      });

      return EMPTY;
    }
  };

  const write = (place: SeedTarget, panel: SavedPanel): void => {
    const value: SavedPanel = {
      tabs: panel.tabs,
      selected: panel.selected,
      open: panel.open,
    };

    if (isNewChatTarget(place)) {
      newChats.set(place, value);
      return;
    }

    const { user } = currentUser.getState();
    if (user === null) return;

    try {
      storage().setItem(panelStorageKey(user.id, place), JSON.stringify(value));
    } catch (error) {
      // A full or blocked storage: the panel keeps working for this tab session.
      logger.warn('[shell] panel tabs not saved', {
        threadId: place,
        error: String(error),
      });
    }
  };

  /** Applies a change to the panel on screen and saves it under its place. */
  const change = (
    next: (panel: SavedPanel) => SavedPanel,
    material: PanelState['material'] = 'offered',
  ): void => {
    const state = store.getState();
    const panel = next(state);
    const sameTab = panel.selected === state.selected;

    store.setState({
      material,
      shownDocument: sameTab ? state.shownDocument : null,
      shownActivity: sameTab ? state.shownActivity : null,
      tabs: panel.tabs,
      selected: panel.selected,
      open: panel.open,
    });

    write(state.place, panel);
  };

  const onScreen = (place: SeedTarget) => ({
    place,
    threadId: isNewChatTarget(place) ? null : place,
  });

  /** The panel of a place as it opens: a hidden one offers nothing for a message. */
  const opened = (place: SeedTarget) => {
    const panel = read(place);
    return {
      ...panel,
      shownDocument: null,
      shownActivity: null,
      material: panel.open ? ('offered' as const) : ('unseen' as const),
    };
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

  // The saved tabs are known by the employee's id, which arrives after the first screen.
  currentUser.subscribe(({ user }, before) => {
    if (user === null || user.id === before.user?.id) return;

    const { place } = store.getState();
    if (!isNewChatTarget(place)) store.setState(opened(place));
  });

  return Object.assign(store, {
    show: (place: SeedTarget): void => {
      const { place: left, visit } = store.getState();
      if (left !== place) {
        store.setState({
          ...opened(place),
          ...onScreen(place),
          visit: visit + 1,
        });
      }
    },
    move: (from: SeedTarget, to: SeedTarget): void => {
      const moved = read(from);
      const panel = joined(read(to), moved);
      const { place } = store.getState();
      // A second message of the same new chat finds nothing left to move.
      if (moved.tabs.length > 0 || moved.open) {
        write(to, panel);
        if (place === to) store.setState(opened(to));
      }

      newChats.delete(from);
      closed.set(to, [...(closed.get(to) ?? []), ...(closed.get(from) ?? [])]);
      closed.delete(from);
      if (place === from) store.setState({ ...panel, ...onScreen(to) });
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
      const { place, tabs, selected, material } = store.getState();
      const tab = tabs.find((candidate) => tabKey(candidate) === key);
      if (tab !== undefined) {
        closed.set(place, [...(closed.get(place) ?? []), tab]);
      }

      change(
        (panel) => withoutTab(panel, key),
        key === selected ? 'offered' : material,
      );
    },
    hasClosedTab: (): boolean =>
      (closed.get(store.getState().place)?.length ?? 0) > 0,
    reopenClosed: (): void => {
      const { place, threadId, tabs } = store.getState();
      const stack = closed.get(place);
      const tab = stack?.at(-1);
      if (stack === undefined || tab === undefined) return;

      closed.set(place, stack.slice(0, -1));
      const key = tabKey(tab);
      // The open tab keeps its params: a beside conversation opened since is not swapped for the closed one.
      if (tabs.some((other) => tabKey(other) === key)) {
        change((panel) => ({ ...panel, selected: key, open: true }));
        return;
      }

      open(threadId, tab);
    },
    toggle: (): void => {
      const { material } = store.getState();

      change(
        (panel) => ({ ...panel, open: !panel.open }),
        material === 'unseen' ? 'offered' : material,
      );
    },
    showDocument: (
      place: SeedTarget,
      documentId: number,
      shown: ShownDocument | null,
    ): void => {
      if (store.getState().place === place) {
        store.setState({ shownDocument: shown && { ...shown, documentId } });
      }
    },
    showActivity: (shown: ShownActivity | null): void =>
      store.setState({ shownActivity: shown }),
    dismissMaterial: (): void => store.setState({ material: 'dismissed' }),
    tabsOf: (place: SeedTarget): readonly PanelTab[] => {
      const state = store.getState();
      return state.place === place ? state.tabs : read(place).tabs;
    },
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

/** The document, file or activity of the panel that goes with the next message. */
export type OpenMaterial =
  | ({ kind: 'document' } & ShownDocument & { documentId: number })
  | ({ kind: 'activity' } & ShownActivity)
  | { kind: 'file'; fileId: string; name: string };

/** What the field of `place` offers to send: the selected tab's document, file or activity; null for any other tab or place. */
export function openMaterialOf(
  state: PanelState,
  place: SeedTarget,
): OpenMaterial | null {
  if (state.place !== place || state.material !== 'offered') return null;

  const tab = selectedTabOf(state);
  if (tab?.kind === 'file') {
    return { kind: 'file', fileId: tab.fileId, name: tab.name };
  }

  const { shownDocument, shownActivity } = state;
  if (tab?.kind === 'activity') {
    return shownActivity !== null && shownActivity.activityId === tab.activityId
      ? { kind: 'activity', ...shownActivity }
      : null;
  }

  return tab?.kind === 'document' &&
    shownDocument?.documentId === tab.documentId
    ? { kind: 'document', ...shownDocument }
    : null;
}

/** What a message written at `place` tells the server of the open panel; undefined — the conversation alone. */
export function screenOf(
  state: PanelState,
  place: SeedTarget,
): Exclude<Screen, { kind: 'thread' }> | undefined {
  const material = openMaterialOf(state, place);
  if (material === null) return undefined;
  if (material.kind === 'file') {
    return { kind: 'file', fileId: material.fileId };
  }
  if (material.kind === 'activity') {
    return { kind: 'activity', activityId: material.activityId };
  }

  const { documentId, version } = material;
  return version === null
    ? undefined
    : { kind: 'document', documentId, version };
}
