import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  ARCHIVE_PATH,
  newChatPath,
  NOTIFICATIONS_PATH,
  pathOf,
  threadIdOf,
  type ShellStatusStore,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';
import { hasSectionScreen } from '@overture-os/ui';

export const NEW_CHAT_PATH = '/';

/** A screen open in the window by its full address: the path, the query and the hash. */
export type WindowTab = {
  key: string;
  address: string;
  /** The name its screen told for the path; a conversation is named by its title in the history. */
  name?: string | undefined;
};

type WindowTabsState = {
  /** In the order they were opened, each path once; never empty. */
  tabs: readonly WindowTab[];
  /** The key of the tab on view. */
  active: string;
};

export type WindowTabs = StoreApi<WindowTabsState> & {
  /** Selects the tab of the address's path and gives it the address; a path not open yet gets a tab at the end. */
  open: (address: string) => void;
  /** Gives the tab another address. When its path is open in another tab, that one stays and this one closes. */
  move: (key: string, address: string) => void;
  /** Names the tab open at the path. */
  rename: (path: string, name: string) => void;
  select: (key: string) => void;
  /** Closes the tab; its right neighbour, else its left one, is selected in its place, and a new chat after the last. */
  close: (key: string) => void;
};

/** Whether the window has a screen for the path; any other page of the server opens in the browser. */
export const opensInTab = (address: string): boolean => {
  const path = pathOf(address);
  return (
    path === NEW_CHAT_PATH ||
    path === ARCHIVE_PATH ||
    path === NOTIFICATIONS_PATH ||
    threadIdOf(path) !== undefined ||
    hasSectionScreen(path)
  );
};

export const activeAddress = ({ tabs, active }: WindowTabsState): string =>
  tabs.find(({ key }) => key === active)?.address ?? NEW_CHAT_PATH;

const tabAt = (address: string): WindowTab => ({
  key: crypto.randomUUID(),
  address,
});

const tabOf = (tabs: readonly WindowTab[], address: string) =>
  tabs.find((tab) => pathOf(tab.address) === pathOf(address));

const withAddress = (
  tabs: readonly WindowTab[],
  key: string,
  address: string,
): WindowTab[] =>
  tabs.map((tab) => {
    if (tab.key !== key) return tab;

    const samePath = pathOf(tab.address) === pathOf(address);
    return { key, address, name: samePath ? tab.name : undefined };
  });

/** One tab at the address; an address the window has no screen for opens a new chat. */
export function createWindowTabs(address = NEW_CHAT_PATH): WindowTabs {
  const first = tabAt(opensInTab(address) ? address : NEW_CHAT_PATH);

  const store = createStore<WindowTabsState>()(() => ({
    tabs: [first],
    active: first.key,
  }));

  return Object.assign(store, {
    open: (address: string): void =>
      store.setState(({ tabs }) => {
        const known = tabOf(tabs, address);
        if (known !== undefined) {
          return {
            tabs: withAddress(tabs, known.key, address),
            active: known.key,
          };
        }

        const opened = tabAt(address);
        return { tabs: [...tabs, opened], active: opened.key };
      }),
    move: (key: string, address: string): void =>
      store.setState(({ tabs, active }) => {
        const other = tabOf(tabs, address);
        if (other === undefined || other.key === key) {
          return { tabs: withAddress(tabs, key, address) };
        }

        return {
          tabs: withAddress(
            tabs.filter((tab) => tab.key !== key),
            other.key,
            address,
          ),
          active: active === key ? other.key : active,
        };
      }),
    rename: (path: string, name: string): void =>
      store.setState(({ tabs }) => ({
        tabs: tabs.map((tab) =>
          pathOf(tab.address) === path ? { ...tab, name } : tab,
        ),
      })),
    select: (key: string): void => store.setState({ active: key }),
    close: (key: string): void =>
      store.setState(({ tabs, active }) => {
        const index = tabs.findIndex((tab) => tab.key === key);
        const next = tabs[index + 1] ?? tabs[index - 1] ?? tabAt(NEW_CHAT_PATH);
        const rest = tabs.filter((tab) => tab.key !== key);
        return {
          tabs: rest.length > 0 ? rest : [next],
          active: active === key ? next.key : active,
        };
      }),
  });
}

/**
 * Keeps the tabs off screen with their conversations: a new chat left before its first message was sent gets the path
 * of the conversation created for it, and a conversation deleted here becomes a new chat. The one whose first message
 * did not go gives its tab, on screen too, back to the page it was started on.
 */
export const followConversations = (
  tabs: WindowTabs,
  status: ShellStatusStore,
): (() => void) =>
  status.subscribe((now, previous) => {
    const { history, startedFrom, newThreadSendFailure: failure } = now;
    if (
      failure?.threadId !== undefined &&
      failure !== previous.newThreadSendFailure
    ) {
      const unsent = tabOf(tabs.getState().tabs, threadPath(failure.threadId));
      if (unsent !== undefined) {
        tabs.move(unsent.key, newChatPath(failure.target));
      }
    }
    if (history !== previous.history) {
      for (const { key, address } of tabs.getState().tabs) {
        const threadId = threadIdOf(pathOf(address));
        if (
          threadId !== undefined &&
          threadId in previous.history &&
          !(threadId in history)
        ) {
          tabs.move(key, NEW_CHAT_PATH);
        }
      }
    }
    if (startedFrom === previous.startedFrom) return;

    for (const [threadId, target] of Object.entries(startedFrom)) {
      if (threadId in previous.startedFrom) continue;

      const waiting = tabOf(tabs.getState().tabs, newChatPath(target));
      if (waiting !== undefined && waiting.key !== tabs.getState().active) {
        tabs.move(waiting.key, threadPath(threadId));
      }
    }
  });
