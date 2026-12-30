'use client';

import { createContext, useContext } from 'react';

import type { PanelTab } from '@overture-os/client';

export type ShellActions = {
  /** Asks MC-11 first while unsaved changes are held (KD-4); the shortcut calls it too. */
  newChat: () => void;
  /** Goes to `address`; asks MC-11 first while unsaved changes are held and the address takes the screen's place. */
  leaveTo: (address: string) => void;
  /** "Retry" for a failed history load of the thread body. */
  retryHistory: (remoteId: string) => void;
  /** "Retry" for a failed switch to a thread opened by URL. */
  retrySwitch: (threadId: string) => void;
  /** Ctrl/⌘+K: the command palette (history-organisation KD-5). */
  openPalette: () => void;
  /** Ctrl/⌘+/, the palette's command and the user menu: the "Keyboard shortcuts" window (HO-13). */
  openShortcuts: () => void;
  /** The first-run tour from its first step: the palette's "Take the tour again" (news-and-tour KD-6). */
  openTour: () => void;
  /** The palette, the shortcuts window or the tour closed itself. */
  closeShellDialog: () => void;
  /**
   * Alt+↑ / Alt+↓ on the screens of "Chats" (AC-11.1): the neighbour in the list's order, reading the next page from
   * its last loaded row; focus goes to the composer.
   */
  openAdjacentThread: (direction: 'previous' | 'next') => Promise<void>;
  /** Alt+[ / Alt+] in a conversation (AC-11.4): the tab round the row, announced by its visible name (MC-16). */
  selectAdjacentTab: (step: 1 | -1) => void;
  /** The palette in a conversation: the panel's last closed tab comes back. */
  reopenClosedTab: () => void;
  /**
   * Ctrl/⌘+F, the header button and the palette (chat-elements EL-10): opens the find bar over the open conversation,
   * or puts focus in its field with the text selected while it is open. False off a conversation's screen, where the
   * browser keeps its own find.
   */
  findInConversation: () => boolean;
  /** The button by "New chat" and the palette (HO-10): the file choice; the imported conversation then opens. */
  importFromFile: () => void;
  /**
   * A button of an app's page: creates a conversation as the composer's first message does, sends
   * `text` to it, writes `tab` selected into its saved panel and goes there, focus in its message field. Rejects when
   * the conversation was not created or the message did not go; a created conversation stays.
   */
  newChatWith: (text: string, tab: PanelTab) => Promise<void>;
};

/** Exported for `ShellLink`, which also renders outside the shell (a link without a guard there). */
export const ShellActionsContext = createContext<ShellActions | null>(null);

export function useShellActions(): ShellActions {
  const actions = useContext(ShellActionsContext);
  if (actions === null)
    throw new Error('useShellActions must be used inside ShellActionsProvider');
  return actions;
}
