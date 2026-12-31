'use client';

import { ArrowUpRightIcon } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useMessages, useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { appPath, recordPath } from '@overture-os/client';
import type { PluginActions } from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { useLogger, type AppLogger } from '../../app-platform';
import { buttonVariants } from '../../button';
import { focusShellTarget } from '../../focus';
import {
  useShellServices,
  type ShellServices,
} from '../../lib/shell/shell-services';
import { pluginName } from '../../plugin-action';
import { ShellLink } from '../../shell-link';
import { isMobileViewport } from '../../sidebar';
import { TabLoading, TabState } from '../../tab-state';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import type { Resource } from '../../use-resource';
import { cn } from '../../utils';

import { AppRead, type AppRecord } from './app-read';
import type { ToChat, ToField } from './app-screen-context';
import { LazyAppView } from './lazy-app-view';
import type { OpenPlugin } from './plugin-calls';

/** What the tab of a shipped plugin's app reads of its panel: the plugins' actions and where it is open. */
type TabPlugins = {
  plugins: Resource<PluginActions[]>;
  /** `null` — a conversation the server does not have yet. */
  place: OpenPlugin['place'] | null;
} & Pick<OpenPlugin, 'projectId'>;

/**
 * The app's tab of the conversation's panel: the app in its current version under the tab row, with the
 * item tab's loading, «no longer exists» and error. The panel mounts only the selected tab's body, so a tab that is not
 * selected or is closed makes no calls.
 */
export function AppTab({
  appId,
  plugins,
  place,
  projectId,
  onClose,
}: {
  appId: string;
  onClose: () => void;
} & TabPlugins) {
  return (
    <AppRead id={appId}>
      {(read) => (
        <TabState
          resource={read}
          gone="app"
          isNotFound={isNotFound}
          onClose={onClose}
        >
          {(record) =>
            record.plugin === null ? (
              <AppTabView
                record={record}
                name={record.name}
                plugin={null}
                onUnavailable={read.reload}
              />
            ) : (
              <PluginTab
                record={record}
                plugins={plugins}
                place={place}
                projectId={projectId}
                onUnavailable={read.reload}
                onClose={onClose}
              />
            )
          }
        </TabState>
      )}
    </AppRead>
  );
}

/** The app of a shipped plugin, once the list with the plugin's actions is read. */
function PluginTab({
  record,
  plugins,
  place,
  projectId,
  onUnavailable,
  onClose,
}: {
  record: AppRecord;
  onUnavailable: () => void;
  onClose: () => void;
} & TabPlugins) {
  const { common } = useMessages();
  const actions = plugins.data?.find((item) => item.appId === record.id);

  const plugin = useMemo(
    () =>
      actions === undefined || place === null
        ? null
        : { actions, place, projectId },
    [actions, place, projectId],
  );

  if (place === null) return <TabLoading />;

  return (
    <TabState
      resource={{
        ...plugins,
        data: plugins.data === undefined ? undefined : plugin,
      }}
      gone="app"
      isNotFound={isNotFound}
      onClose={onClose}
    >
      {(open) => (
        <AppTabView
          record={record}
          name={pluginName(common.builtinNames, open.actions)}
          plugin={open}
          onUnavailable={onUnavailable}
        />
      )}
    </TabState>
  );
}

function AppTabView({
  record,
  name,
  plugin,
  onUnavailable,
}: {
  record: AppRecord;
  /** The name of the app, or of its shipped plugin in the page's language. */
  name: string;
  plugin: OpenPlugin | null;
  onUnavailable: () => void;
}) {
  const t = useTranslations('apps.tab');
  const toChat = useTabToChat();
  const toField = useTabToField();
  return (
    <section
      aria-label={name}
      tabIndex={-1}
      className="flex min-w-0 flex-col outline-none"
    >
      {/* The tab row stays put while the body scrolls. */}
      <div className="bg-sidebar sticky -top-4 z-10 -mx-4 -mt-4 mb-4 flex h-8 shrink-0 items-center justify-between border-b px-4">
        {/* A shipped plugin has no versions for its user. */}
        <span className="text-muted-foreground text-caption tabular-nums">
          {plugin === null && t('version', { version: record.version })}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <ShellLink
                href={
                  plugin === null
                    ? appPath(record.id)
                    : recordPath(plugin.actions.pluginId)
                }
                aria-label={t('openPageLabel', { name })}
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
      {/* One screen per version and, in a plugin's app, per place: another one starts with fresh reads and forms. */}
      <LazyAppView
        key={`${record.version}:${plugin?.place.threadId ?? plugin?.place.projectId ?? ''}`}
        record={record}
        plugin={plugin}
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
  const place = useStore(panel, (state) => state.place);
  return useCallback(
    (text: string) => {
      composerSeed.append(place, text);
      showField(panel, logger);
    },
    [place, panel, composerSeed, logger],
  );
}
