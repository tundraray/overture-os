'use client';

import { ShortcutHelp } from '../../../elements';
import { useShellActions } from '../../../lib/shell';
import { useShellDialog } from '../shell-actions-provider';

export function ShortcutsDialog() {
  const open = useShellDialog() === 'shortcuts';
  const { closeShellDialog } = useShellActions();
  return <ShortcutHelp open={open} closeShellDialog={closeShellDialog} />;
}
