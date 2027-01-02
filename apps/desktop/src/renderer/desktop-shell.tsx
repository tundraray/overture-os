import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  ChatShell,
  isHeld,
  SidebarProvider,
  useShellServices,
} from '@overture-os/ui';

import { DesktopAppPlatform } from './app-platform';
import { logger } from './logger';
import { TabRow } from './tab-row';
import {
  savedSidebar,
  saveSidebarOpen,
  saveSidebarWidth,
} from './window-storage';
import { followConversations } from './window-tabs';
import type { UserChange, Workspace } from './workspace';

/** The shared shell in the window: the saved sidebar, the row of tabs and the question before the window closes. */
export function DesktopShell({
  tabs,
  services,
  changeUser,
  waitsForServer,
}: Omit<Workspace, 'user'> & {
  changeUser: (change: UserChange) => void;
  /** The connection with the server is lost. */
  waitsForServer: boolean;
}) {
  const [sidebar] = useState(savedSidebar);
  useEffect(() => followConversations(tabs, services.status), [tabs, services]);

  return (
    <SidebarProvider
      {...sidebar}
      onOpenChange={saveSidebarOpen}
      onWidthChange={saveSidebarWidth}
    >
      <DesktopAppPlatform
        tabs={tabs}
        services={services}
        changeUser={changeUser}
        waitsForServer={waitsForServer}
      >
        <ChatShell
          services={services}
          tabs={<TabRow tabs={tabs} />}
          appWatches={<UnsavedChanges />}
        />
      </DesktopAppPlatform>
    </SidebarProvider>
  );
}

/** Holds a closing window while it has unsaved changes; the main process asks in these words. */
function UnsavedChanges() {
  const t = useTranslations('shell.leaveGuard');
  const { leaveGuard } = useShellServices();
  const holding = useStore(leaveGuard, (state) => isHeld(state));

  useEffect(() => {
    window.desktop
      .setUnsavedChangesPrompt({
        title: t('titleDocument'),
        message: t('bodyNew'),
        stay: t('stay'),
        leave: t('leaveDocument'),
      })
      .catch((error: unknown) =>
        logger.warn('desktop unsaved changes prompt not set', { error }),
      );
  }, [t]);

  useEffect(() => {
    if (!holding) return;

    const hold = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [holding]);

  return null;
}
