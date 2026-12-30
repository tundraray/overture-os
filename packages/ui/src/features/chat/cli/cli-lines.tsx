'use client';

import { UnplugIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { COMPACTING_ICON, MarkLine } from '../../../history-mark';
import { useFeedSelector } from '../feed/feed-context';

import { useCli } from './use-cli';

/** A turn of the CLI runs, and its computer is not connected. */
export function CliOfflineLine() {
  const t = useTranslations('agents.cli');
  return (
    <p
      data-slot="cli-offline"
      className="text-muted-foreground flex min-w-0 items-start gap-1 text-caption"
    >
      <span
        aria-hidden
        className="inline-flex size-4 shrink-0 items-center justify-center"
      >
        <UnplugIcon className="size-3.5" />
      </span>
      <span className="min-w-0">{t('offline')}</span>
    </p>
  );
}

/** The CLI compacts its context because the user asked here: until the turn ends its feed has no entry of it. */
export function CliCompacting() {
  const t = useTranslations('chat.cli');
  const { executor, cli } = useCli();
  const compacting = useFeedSelector((state) => state.compacting, false);
  return executor !== null && compacting ? (
    <MarkLine
      Icon={COMPACTING_ICON}
      text={t('compacting', { cli })}
      at={null}
    />
  ) : null;
}
