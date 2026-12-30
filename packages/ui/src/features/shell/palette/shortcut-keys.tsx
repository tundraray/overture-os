'use client';

import { useShellActions } from '../../../lib/shell/shell-actions';
import { ShortcutHelp } from '../../../shortcut-help';
import { useShellDialog } from '../shell-actions-provider';

export function ShortcutsDialog() {
  const open = useShellDialog() === 'shortcuts';
  const { closeShellDialog } = useShellActions();
  return <ShortcutHelp open={open} closeShellDialog={closeShellDialog} />;
}
