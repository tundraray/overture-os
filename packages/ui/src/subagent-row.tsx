'use client';

// Copied from the assistant-ui registry item `elements-subagent-list` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of agent-run-card.md: the registry's `paper` surface and `mono` caption are our `--card` item and Mono text.
// Changed: the done/spinner pair is the item's `AgentStatus` icon; an agent's name opens its chat over the item's
// whole height and its model stands beside it — in a row narrower than 448 px in the status hint and for the screen
// reader alone; the progress bar stays only on a list delegation's item, which shows its count in the model's place;
// a completed agent's report handoff is an item of the list in the same frame; the summary card (`showSummary`) is
// removed; `pct` of the registry's `range` lives here, its only caller.
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { cliExecutorOfModel, cliNameOf } from '@overture-os/client';

import { AgentStatus, type AgentStatusView } from './agent-status';
import { CliName } from './cli-name';
import { cn } from './utils';

export type OpenAgent = (
  agent: { agentId: string; name: string },
  button: HTMLElement,
) => void;
export type AgentAside =
  | { kind: 'model'; model: string }
  | {
      kind: 'time';
      time: string;
      /** The second line: why a queued agent waits; null for any other agent. */
      note: string | null;
    };

export type ListedAgent = {
  key: string;
  status: AgentStatusView;
  name: string;
} & (
  | { kind: 'agent'; agentId: string; aside: AgentAside }
  | { kind: 'pending' }
  | {
      kind: 'delegation';
      /** The count in the model's place: done of all, then the failed. */
      count: ReactNode;
      done: number;
      total: number;
      ended: boolean;
      /** The bar's accessible name. */
      barLabel: string;
    }
);

/** `value` as a share of `total`, as a percentage in `0…100`. */
function pct(value: number, total: number) {
  if (!(total > 0)) return 0;

  return Math.min(100, Math.max(0, (value / total) * 100));
}

/**
 * One agent of the list without the item's frame, which the list, the tree or the Overview's widget gives it: the status icon, the
 * name — a button that opens the agent's chat — and, on the right, its model, its run time, or a delegation's count.
 */
export function SubagentRow({
  item,
  onOpen,
  className,
}: {
  item: ListedAgent;
  onOpen: OpenAgent;
  className?: string;
}) {
  const t = useTranslations('agents.status');
  const aside = item.kind === 'agent' ? item.aside : null;
  const note = aside?.kind === 'time' ? aside.note : null;
  const model = aside?.kind === 'model' ? aside.model : undefined;
  const cli = cliExecutorOfModel(model);
  return (
    <div
      className={cn('@container flex flex-col gap-1.5 px-3 py-2', className)}
    >
      <div className="flex h-5 min-w-0 items-center gap-2">
        <AgentStatus
          variant="icon"
          status={item.status}
          detail={cli === null ? model : cliNameOf(cli)}
          className="shrink-0"
        />
        {item.kind === 'agent' ? (
          <button
            type="button"
            title={item.name}
            onClick={(event) => onOpen(item, event.currentTarget)}
            // The tree's and the Overview's row says its status, time and note with the name (overview-widget.md, Accessibility).
            aria-label={
              aside?.kind === 'time'
                ? [item.name, t(item.status), aside.time, note]
                    .filter((part) => part !== null)
                    .join(', ')
                : undefined
            }
            className="text-foreground focus-visible:ring-ring -my-2 min-w-0 flex-1 truncate rounded-sm py-2 text-start text-ui font-medium outline-none hover:underline focus-visible:ring-2"
          >
            {item.name}
          </button>
        ) : (
          <span
            title={item.name}
            className="text-foreground min-w-0 flex-1 truncate text-ui font-medium"
          >
            {item.name}
          </span>
        )}
        {cli === null ? (
          model !== undefined && (
            <span className="text-muted-foreground shrink-0 font-mono text-mono @max-md:sr-only">
              {model}
            </span>
          )
        ) : (
          <CliName
            executor={cli}
            className="text-muted-foreground text-caption"
          />
        )}
        {aside?.kind === 'time' && (
          <span
            aria-hidden
            className="text-muted-foreground shrink-0 text-caption tabular-nums"
          >
            {aside.time}
          </span>
        )}
        {item.kind === 'delegation' && (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-caption tabular-nums">
            {item.count}
          </span>
        )}
      </div>
      {note !== null && (
        <p
          aria-hidden
          className="text-muted-foreground truncate ps-5.5 text-caption"
        >
          {note}
        </p>
      )}
      {item.kind === 'delegation' && (
        <span
          role="progressbar"
          aria-label={item.barLabel}
          aria-valuemin={0}
          aria-valuemax={item.total}
          aria-valuenow={item.done}
          className="bg-border h-1 w-full overflow-hidden rounded-full forced-colors:outline"
        >
          <span
            className={cn(
              'block h-full rounded-full transition-[width] duration-(--duration-normal) forced-color-adjust-none motion-reduce:transition-none',
              item.ended ? 'bg-success' : 'bg-muted-foreground',
            )}
            style={{ width: `${pct(item.done, item.total)}%` }}
          />
        </span>
      )}
    </div>
  );
}
