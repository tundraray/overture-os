'use client';

import * as React from 'react';
import { SidebarProvider as ShellProvider } from '@overture-os/ui';
import {
  SIDEBAR_COOKIE_MAX_AGE,
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
} from '@/lib/shell/sidebar-settings';
import { logger } from '@/lib/logger';

function saveOpen(open: boolean) {
  document.cookie = `${SIDEBAR_STATE_COOKIE}=${open}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
}

function saveWidth(to: number, from: number) {
  document.cookie = `${SIDEBAR_WIDTH_COOKIE}=${to}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
  logger.info('shell: sidebar width saved', { from, to });
}

export function SidebarProvider(
  props: React.ComponentProps<typeof ShellProvider>,
) {
  return (
    <ShellProvider
      {...props}
      onOpenChange={saveOpen}
      onWidthChange={saveWidth}
    />
  );
}
