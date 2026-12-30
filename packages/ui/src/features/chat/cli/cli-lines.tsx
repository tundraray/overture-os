'use client';

import { InfoIcon, UnplugIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { CliLineData } from '@overture-os/client';
import { COMPACTING_ICON, MarkLine } from '../../../history-mark';
import { useFeedSelector } from '../feed/feed-context';
import { useCli } from './use-cli';

const LINE_ICON = { completeness: InfoIcon, offline: UnplugIcon } as const;

/** A line of a CLI's feed no entry stands behind: how whole the feed is, or that the computer is not connected. */
export function CliLine({ data: { line } }: { data: CliLineData }) {
  const t = useTranslations('agents.cli');
  const { cli } = useCli();
  const Icon = LINE_ICON[line];
  return (
    <p
      data-slot="cli-line"
      className="text-muted-foreground flex min-w-0 items-start gap-1 text-caption"
    >
      <span
        aria-hidden
        className="inline-flex size-4 shrink-0 items-center justify-center"
      >
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0">{t(line, { cli })}</span>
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
