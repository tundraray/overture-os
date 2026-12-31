import { cliNameOf } from '@overture-os/client';
import type { CliExecutor } from '@overture-os/contracts';

import { cn } from '../lib';

import { CLI_ICON } from './composer-records';

/** The CLI that answers: its icon and name. */
export function CliName({
  executor,
  className,
}: {
  executor: CliExecutor;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1', className)}>
      <CLI_ICON aria-hidden className="size-3.5" />
      {cliNameOf(executor)}
    </span>
  );
}
