'use client';
import { ShortcutHelp } from '@overture-os/ui';
import { useShellDialog } from '@/features/shell/shell-actions-provider';
import { useShellActions } from '@/lib/shell/shell-actions';
export function ShortcutsDialog() {
  const open = useShellDialog() === 'shortcuts';
  const { closeShellDialog } = useShellActions();
  return <ShortcutHelp open={open} closeShellDialog={closeShellDialog} />;
}
