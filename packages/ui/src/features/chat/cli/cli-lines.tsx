'use client';

import { InfoIcon, UnplugIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { CliLineData } from '@overture-os/client';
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
