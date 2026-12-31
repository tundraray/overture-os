'use client';

import { useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { shortcutLabel, type Shortcut } from '../../keyboard-shortcuts';
import { useShellActions } from '../../lib/shell/shell-actions';
import {
  useApplePlatform,
  useShellShortcuts,
  useSidebarShortcut,
} from '../../shell-shortcuts';
import { useSidebar } from '../../sidebar';

export function useGlobalShortcuts() {
  const { toggleSidebar } = useSidebar();
  useSidebarShortcut(toggleSidebar);
  const logger = useLogger();
  const actions = useShellActions();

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
    composer: () => focusShellTarget('composer', logger, { byCommand: true }),
    'previous-tab': () => actions.selectAdjacentTab(-1),
    'next-tab': () => actions.selectAdjacentTab(1),
  };

  useShellShortcuts((shortcut) =>
    shortcut === 'find-in-conversation'
      ? actions.findInConversation()
      : run[shortcut](),
  );
}

/** Tooltip hint for a shortcut with the platform's modifier symbol: «Ctrl+B» or «⌘+B». */
export function useShortcutLabel(shortcut: Shortcut): string {
  return shortcutLabel(shortcut, useApplePlatform());
}
