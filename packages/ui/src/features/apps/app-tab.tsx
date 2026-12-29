'use client';

import { isMobileViewport } from '../../sidebar';
import { buttonVariants } from '../../button';
import { cn } from '../../utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { focusShellTarget } from '../../focus';
import { ShellLink } from '../../shell-link';
import {
  useShellServices,
  type ShellServices,
} from '../../lib/shell/shell-services';
import { useCallback, useMemo } from 'react';
import { ArrowUpRightIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { isNotFound } from '../../admin-errors';
import { useLogger, type AppLogger } from '../../app-platform';
import { TabState } from '../../tab-state';
import { LazyAppView } from './lazy-app-view';

import { AppRead, type AppRecord } from './app-read';
import type { ToChat, ToField } from './app-screen-context';
import { appPath, NEW_THREAD_TARGET } from '@overture-os/client';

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
        <TabState
          resource={read}
          gone="app"
          isNotFound={isNotFound}
          onClose={onClose}
        >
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
      <LazyAppView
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
function showField(panel: ShellServices['panel'], logger: AppLogger): void {
  if (isMobileViewport() && panel.getState().open) panel.toggle();
  focusShellTarget('composer', logger);
}

/**
 * A button's message goes to the tab's conversation in the quiet mode of "To main chat": a busy chat puts it in the
 * queue tray, and a refusal rejects without touching the composer (the store logs it). Below 768 px the field
 * is shown. Null before the conversation has an id.
 */
function useTabToChat(): ToChat | null {
  const { panel, feeds } = useShellServices();
  const logger = useLogger();
  const threadId = useStore(panel, (state) => state.threadId);
  return useMemo(
    () =>
      threadId === null
        ? null
        : async (text: string) => {
            await feeds.forThread(threadId).send(text, { quiet: true });
            if (isMobileViewport()) showField(panel, logger);
          },
    [threadId, panel, feeds, logger],
  );
}

/** A message about the app goes after the draft of the tab's conversation, and its field is shown. */
function useTabToField(): ToField {
  const { panel, composerSeed } = useShellServices();
  const logger = useLogger();
  const threadId = useStore(panel, (state) => state.threadId);
  return useCallback(
    (text: string) => {
      composerSeed.append(threadId ?? NEW_THREAD_TARGET, text);
      showField(panel, logger);
    },
    [threadId, panel, composerSeed, logger],
  );
}
