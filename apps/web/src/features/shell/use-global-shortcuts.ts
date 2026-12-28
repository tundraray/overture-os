import {
  useApplePlatform,
  useShellShortcuts,
  shortcutLabel,
  type Shortcut,
} from '@overture-os/ui';
import { useShellActions } from '@/lib/shell/shell-actions';
import { focusShellTarget } from '@/lib/focus';
export { useApplePlatform } from '@overture-os/ui';
export function useGlobalShortcuts() {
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
    composer: () => focusShellTarget('composer'),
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
