'use client';

import * as React from 'react';
import { SidebarProvider as ShellProvider, useSidebar } from '@overture-os/ui';
import {
  SIDEBAR_COOKIE_MAX_AGE,
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
} from '@/lib/shell/sidebar-settings';
import { isShortcutBlocked, matchShortcut } from '@/lib/keyboard-shortcuts';
import { logger } from '@/lib/logger';

function saveOpen(open: boolean) {
  document.cookie = `${SIDEBAR_STATE_COOKIE}=${open}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
}

function saveWidth(to: number, from: number) {
  document.cookie = `${SIDEBAR_WIDTH_COOKIE}=${to}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
  logger.info('shell: sidebar width saved', { from, to });
}

function SidebarShortcuts() {
  const { toggleSidebar } = useSidebar();

  // Ctrl/⌘+B toggles the sidebar (the drawer on mobile), except where global shortcuts are blocked or the press has
  // already done something: in a text being edited it is Bold.
  React.useEffect(() => {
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

  return null;
}

export function SidebarProvider({
  children,
  ...props
}: React.ComponentProps<typeof ShellProvider>) {
  return (
    <ShellProvider {...props} onOpenChange={saveOpen} onWidthChange={saveWidth}>
      <SidebarShortcuts />
      {children}
    </ShellProvider>
  );
}
