'use client';

import { useCallback, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { cliOf, LIBRARY_PATH, recordPath } from '@overture-os/client';
import type { CliExecutor } from '@overture-os/contracts';

import { LINK_CLASS } from '../../../lib';
import { useShellServices } from '../../../lib/shell';
import { ShellLink } from '../../../shared';
import { useFeedSelector } from '../feed/feed-context';

import { CliInterrupt } from './cli-interrupt';
import { useCli } from './use-cli';

/** The conversation is with a CLI whose plugin is off, so it takes no message. */
export const useCliClosed = (): boolean =>
  useFeedSelector(({ view }) => cliOf(view)?.pluginOff ?? false, false);

/** In place of the message field while the plugin is off: the way to turn it on, and "Interrupt" while a turn runs. */
export function CliClosed() {
  const t = useTranslations('chat.cli');
  const { executor, cli } = useCli();
  const line = useRef<HTMLParagraphElement>(null);
  const focusLine = useCallback(() => line.current?.focus(), []);
  return (
    <div className="text-muted-foreground flex min-h-9 flex-wrap items-center justify-between gap-2 px-2 text-ui">
      <p ref={line} tabIndex={-1} className="min-w-0 outline-none">
        {t('pluginOff', { plugin: cli })}{' '}
        {executor !== null && <PluginLink executor={executor} />}
      </p>
      <CliInterrupt onEnd={focusLine} />
    </div>
  );
}

function PluginLink({ executor }: { executor: CliExecutor }) {
  const t = useTranslations('chat.cli');
  const { libraryIndex } = useShellServices();

  const pluginId = useStore(libraryIndex, ({ records }) =>
    [...(records?.values() ?? [])].find(
      ({ kind, builtinKey }) => kind === 'plugin' && builtinKey === executor,
    ),
  )?.id;

  return (
    <ShellLink
      href={pluginId === undefined ? LIBRARY_PATH : recordPath(pluginId)}
      className={LINK_CLASS}
    >
      {t('openInLibrary')}
    </ShellLink>
  );
}
