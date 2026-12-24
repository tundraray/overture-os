'use client';

import { useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { ArrowUpRightIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { ShellLink } from '@/components/shell-link';
import { TabError, TabLoading, TabState } from '@/components/tab-state';
import { buttonVariants } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { isMobileViewport } from '@/hooks/use-mobile';
import { focusShellTarget } from '@/lib/focus';
import { logger } from '@/lib/logger';
import { appPath } from '@/lib/shell-route';
import { NEW_THREAD_TARGET } from '@/lib/shell/composer-seed';
import {
  useShellServices,
  type ShellServices,
} from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';
import { AppRead, type AppRecord } from './app-read';
import type { ToChat, ToField } from './app-screen-context';

/** The renderer's code did not arrive; only a page reload asks for it again. */
function AppViewNotLoaded() {
  const t = useTranslations('shell.panel');
  return (
    <TabError text={t('loadError')} onRetry={() => window.location.reload()} />
  );
}

/** The app renderer is its own chunk, loaded with the first app a page shows. */
const AppView = dynamic(
  () =>
    import('./app-view').then(
      (m) => m.AppView,
      (error: unknown) => {
        logger.warn('apps: app screen not loaded', { error });
        return AppViewNotLoaded;
      },
    ),
  { loading: () => <TabLoading /> },
);

/**
 * The app's tab of the conversation's panel: the app in its current version under the tab row, with the
 * item tab's loading, «no longer exists» and error. The panel mounts only the selected tab's body, so a tab that is not
 * selected or is closed makes no calls.
 */
export function AppTab({
  appId,
  onClose,
}: {
  appId: string;
  onClose: () => void;
}) {
  return (
    <AppRead id={appId}>
      {(read) => (
        <TabState resource={read} gone="app" onClose={onClose}>
          {(record) => (
            <AppTabView record={record} onUnavailable={read.reload} />
          )}
        </TabState>
      )}
    </AppRead>
  );
}

function AppTabView({
  record,
  onUnavailable,
}: {
  record: AppRecord;
  onUnavailable: () => void;
}) {
  const t = useTranslations('apps.tab');
  const toChat = useTabToChat();
  const toField = useTabToField();
  return (
    <section
      aria-label={record.name}
      tabIndex={-1}
      className="flex min-w-0 flex-col outline-none"
    >
      {/* The tab row stays put while the body scrolls. */}
      <div className="bg-sidebar sticky -top-4 z-10 -mx-4 -mt-4 mb-4 flex h-8 shrink-0 items-center justify-between border-b px-4">
        <span className="text-muted-foreground text-caption tabular-nums">
          {t('version', { version: record.version })}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <ShellLink
                href={appPath(record.id)}
                aria-label={t('openPageLabel', { name: record.name })}
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
                  'text-muted-foreground hover:text-foreground size-7 p-0',
                )}
              />
            }
          >
            <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('openPage')}</TooltipContent>
        </Tooltip>
      </div>
      {/* One screen per version: a new version starts with fresh filters and forms. */}
      <AppView
        key={record.version}
        record={record}
        onUnavailable={onUnavailable}
        toChat={toChat}
        toField={toField}
      />
    </section>
  );
}

/** Shows the conversation's field with the focus in it: below 768 px the shelf covers it, so the shelf closes. */
function showField(panel: ShellServices['panel']): void {
  if (isMobileViewport() && panel.getState().open) panel.toggle();
  focusShellTarget('composer');
}

/**
 * A button's message goes to the tab's conversation in the quiet mode of "To main chat": a busy chat puts it in the
 * queue tray, and a refusal rejects without touching the composer (the store logs it). Below 768 px the field
 * is shown. Null before the conversation has an id.
 */
function useTabToChat(): ToChat | null {
  const { panel, feeds } = useShellServices();
  const threadId = useStore(panel, (state) => state.threadId);
  return useMemo(
    () =>
      threadId === null
        ? null
        : async (text: string) => {
            await feeds.forThread(threadId).send(text, { quiet: true });
            if (isMobileViewport()) showField(panel);
          },
    [threadId, panel, feeds],
  );
}

/** A message about the app goes after the draft of the tab's conversation, and its field is shown. */
function useTabToField(): ToField {
  const { panel, composerSeed } = useShellServices();
  const threadId = useStore(panel, (state) => state.threadId);
  return useCallback(
    (text: string) => {
      composerSeed.append(threadId ?? NEW_THREAD_TARGET, text);
      showField(panel);
    },
    [threadId, panel, composerSeed],
  );
}
