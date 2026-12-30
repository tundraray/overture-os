'use client';

import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';

import {
  isApplePlatform,
  isShortcutBlocked,
  matchShortcut,
  type Shortcut,
} from './keyboard-shortcuts';
import { noSubscription } from './no-subscription';

export function useShellShortcuts(
  run: (shortcut: Exclude<Shortcut, 'toggle-sidebar'>) => boolean | void,
) {
  const invoke = useEffectEvent(run);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchShortcut(event);
      if (
        shortcut === null ||
        shortcut === 'toggle-sidebar' ||
        isShortcutBlocked(event)
      )
        return;
      // Ctrl/⌘+F is taken from the browser only on a conversation's screen (chat-elements EL-10).
      if (invoke(shortcut) === false) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () =>
      window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);
}

const getApplePlatform = (): boolean => isApplePlatform(navigator);
// The server does not know the platform; hints render «Ctrl» until hydration.
const getServerApplePlatform = (): boolean => false;

/** Whether this is macOS or iOS, where shortcuts show ⌘ and ⌥. */
export function useApplePlatform(): boolean {
  return useSyncExternalStore(
    noSubscription,
    getApplePlatform,
    getServerApplePlatform,
  );
}

export function useSidebarShortcut(toggleSidebar: () => void) {
  // Ctrl/⌘+B toggles the sidebar (the drawer on mobile), except where global shortcuts are blocked or the press has
  // already done something: in a text being edited it is Bold.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        matchShortcut(event) !== 'toggle-sidebar' ||
        isShortcutBlocked(event)
      ) {
        return;
      }
      event.preventDefault();
      toggleSidebar();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);
}
