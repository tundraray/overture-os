'use client';

import { useCallback, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { cliOf, LIBRARY_PATH, recordPath } from '@overture-os/client';
import type { CliClosedReason, CliExecutor } from '@overture-os/contracts';

import { useShellServices } from '../../../lib/shell/shell-services';
import { LINK_CLASS } from '../../../markdown-classes';
import { ShellLink } from '../../../shell-link';
import { useFeedSelector } from '../feed/feed-context';

import { CliInterrupt } from './cli-interrupt';
import { useCli } from './use-cli';

/** Why the conversation with a CLI takes no message here; null — it takes them, or is not with a CLI. */
export const useCliClosed = (): CliClosedReason | null =>
  useFeedSelector(({ view }) => cliOf(view)?.closed ?? null, null);

/** In place of the message field: why there is none, and "Interrupt" while a turn runs. */
export function CliClosed({ reason }: { reason: CliClosedReason }) {
  const t = useTranslations('chat.cli');
  const { executor, cli } = useCli();
  const line = useRef<HTMLParagraphElement>(null);
  const focusLine = useCallback(() => line.current?.focus(), []);
  return (
    <div className="text-muted-foreground flex min-h-9 flex-wrap items-center justify-between gap-2 px-2 text-ui">
      <p ref={line} tabIndex={-1} className="min-w-0 outline-none">
        {reason === 'plugin_off' ? (
          <>
            {t('pluginOff', { plugin: cli })}{' '}
            {executor !== null && <PluginLink executor={executor} />}
          </>
        ) : (
          t('closed', { cli })
        )}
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
