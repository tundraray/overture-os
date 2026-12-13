'use client';

import { useMemo } from 'react';
import { ArrowUpRightIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { ShellLink } from '@/components/shell-link';
import { TabState } from '@/components/tab-state';
import { buttonVariants } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { isMobileViewport } from '@/hooks/use-mobile';
import { focusShellTarget } from '@/lib/focus';
import { appPath } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';
import { AppRead, type AppRecord } from './app-read';
import type { ToChat } from './app-screen-context';
import { AppView } from './app-view';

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
      />
    </section>
  );
}

/**
 * A button's message goes to the tab's conversation in the quiet mode of "To main chat": a busy chat puts it in the
 * queue tray, and a refusal rejects without touching the composer (the store logs it). Below 768 px the shelf covers
 * the feed: it closes, and focus goes to the message field. Null before the conversation has an id.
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
            if (!isMobileViewport()) return;
            if (panel.getState().open) panel.toggle();
            focusShellTarget('composer');
          },
    [threadId, panel, feeds],
  );
}
