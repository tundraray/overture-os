import { useEffect, useSyncExternalStore } from 'react';
import { noSubscription } from '@/lib/no-subscription';
import { useShellActions } from '@/lib/shell/shell-actions';
import { focusShellTarget } from '@/lib/focus';
import {
  isApplePlatform,
  isShortcutBlocked,
  matchShortcut,
  shortcutLabel,
  type Shortcut,
} from '@/lib/keyboard-shortcuts';

/**
 * The shell's one keydown listener (history-organisation KD-4): on the window in the capture phase, so a matched
 * shortcut is stopped before the focused element sees it — Alt+Enter must not send the composer's text (AC-11.2). It
 * does nothing where `isShortcutBlocked` says so; the palette closes itself on its own Ctrl/⌘+K. Ctrl/⌘+B stays with
 * `SidebarProvider` under the same guard.
 */
export function useGlobalShortcuts(): void {
  const actions = useShellActions();

  useEffect(() => {
    const run: Readonly<
      Record<
        Exclude<Shortcut, 'toggle-sidebar' | 'find-in-conversation'>,
        () => void
      >
    > = {
      palette: actions.openPalette,
      shortcuts: actions.openShortcuts,
      'new-chat': actions.newChat,
      'previous-thread': () => void actions.openAdjacentThread('previous'),
      'next-thread': () => void actions.openAdjacentThread('next'),
      composer: () => focusShellTarget('composer'),
      'previous-tab': () => actions.selectAdjacentTab(-1),
      'next-tab': () => actions.selectAdjacentTab(1),
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchShortcut(event);
      if (
        shortcut === null ||
        shortcut === 'toggle-sidebar' ||
        isShortcutBlocked(event)
      )
        return;
      // Ctrl/⌘+F is taken from the browser only on a conversation's screen (chat-elements EL-10).
      if (shortcut === 'find-in-conversation') {
        if (!actions.findInConversation()) return;
      } else run[shortcut]();
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () =>
      window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [actions]);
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

/** Tooltip hint for a shortcut with the platform's modifier symbol: «Ctrl+B» or «⌘+B». */
export function useShortcutLabel(shortcut: Shortcut): string {
  return shortcutLabel(shortcut, useApplePlatform());
}
