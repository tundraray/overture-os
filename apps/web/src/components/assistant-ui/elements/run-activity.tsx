'use client';

// Copied from the assistant-ui registry item `elements-run-activity` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of run-activity.md. The registry's own collapsible root is the shared `@/components/collapsible-root`.
// Changed: a turn's chain keeps its results in view while collapsed, so the disclosure is split into
// step segments (`RunActivitySteps`) that share the summary's open state, in place of one list of entries; the latest
// activity line, the attention slot and the final-answer slot are removed — the message draws those under the chain;
// a chain of one step hides the summary (`summaryHidden`).

import { cn } from '@overture-os/ui';
import { createContext, useContext, type ReactNode } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/collapsible-root';

export type RunActivityStatus = 'running' | 'complete' | 'incomplete';

export type RunActivityProps = {
  status: RunActivityStatus;
  statusLabel: ReactNode;
  /** The part of the summary that stays whole when the summary truncates (its start gives way first). */
  trailingLabel?: ReactNode;
  /** The summary's accessible name when its visible parts cannot carry it. */
  ariaLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A chain of one step draws no summary: the step is its own row, in the same tree a longer chain uses. */
  summaryHidden?: boolean;
  /** The chain along the guide line: step segments and the rows that stay in view. */
  children: ReactNode;
  className?: string;
};

/** Whether the step segments show: the summary's open state. */
const RunActivityOpen = createContext(false);

export function RunActivity({
  status,
  statusLabel,
  trailingLabel,
  ariaLabel,
  open,
  onOpenChange,
  summaryHidden = false,
  children,
  className,
}: RunActivityProps) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      data-slot="run-activity"
      data-status={status}
      className={cn('flex w-full min-w-0 flex-col', className)}
    >
      <CollapsibleTrigger
        data-slot="chain-trigger"
        aria-label={ariaLabel}
        className={cn(
          'group/trigger focus-inset text-muted-foreground hover:text-foreground focus-visible:text-foreground data-panel-open:text-foreground flex min-h-5 w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-start text-ui transition-colors duration-(--duration-fast) outline-none hover:duration-0 focus-visible:ring-2 focus-visible:ring-ring touch:min-h-9',
          // The open summary sticks to the top of the feed while its steps are on screen (run-activity.md, part 1).
          'data-panel-open:bg-background data-panel-open:border-border-seam data-panel-open:sticky data-panel-open:top-0 data-panel-open:z-10 data-panel-open:border-b max-md:data-panel-open:top-(--page-top,0px)',
          summaryHidden && 'hidden',
        )}
      >
        <span
          data-slot="chain-trigger-label"
          className="flex min-w-0 items-center gap-1.5 tabular-nums"
        >
          {statusLabel}
        </span>
        {trailingLabel}
        <ChevronDownIcon
          aria-hidden
          className="text-subtle-foreground size-3 shrink-0 opacity-0 transition-transform duration-(--duration-normal) group-hover/trigger:opacity-100 group-focus-visible/trigger:opacity-100 group-data-panel-open/trigger:rotate-180 group-data-panel-open/trigger:opacity-100 motion-reduce:transition-none touch:opacity-100"
        />
      </CollapsibleTrigger>
      <RunActivityOpen value={open}>
        {/* A focused row scrolls clear of the stuck summary (run-activity.md, Accessibility). */}
        <div
          className={cn(
            'flex min-w-0 flex-col text-ui wrap-anywhere [&_a]:scroll-mt-10 [&_button]:scroll-mt-10',
            // A lone step stands as its own row, without the guide line of a summary.
            !summaryHidden && 'guide-line',
          )}
        >
          {children}
        </div>
      </RunActivityOpen>
    </Collapsible>
  );
}

/** A run of steps the collapsed chain hides; the rows between segments stay in view. */
export function RunActivitySteps({ children }: { children: ReactNode }) {
  const open = useContext(RunActivityOpen);
  return (
    <Collapsible open={open} className="flex min-w-0 flex-col">
      <CollapsibleContent className="data-open:animate-collapsible-down data-closed:animate-collapsible-up overflow-hidden ease-(--ease-out) [--tw-duration:var(--duration-normal)] data-closed:pointer-events-none motion-reduce:animate-none">
        <div className="flex min-w-0 flex-col">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
