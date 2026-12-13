'use client';

// Copied from the assistant-ui registry item `elements-subagent-list` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of agent-run-card.md: the registry's `paper` surface and `mono` caption are our `--card` item and Mono text.
// Changed: the done/spinner pair is the item's `AgentStatus` icon; an agent's name links to its page over the item's
// whole height and its model stands beside it — below 480 px in the status hint, for the screen reader and while the
// name has focus; the progress bar stays only on a list delegation's item, which shows its count in the model's place;
// a completed agent's report handoff is an item of the list in the same frame; the summary card (`showSummary`) is
// removed; `pct` of the registry's `range` lives here, its only caller.

import type { ComponentProps, ReactNode } from 'react';
import Link from 'next/link';
import { AgentStatus, type AgentStatusView } from '@/components/agent-status';
import {
  AgentHandoff,
  type AgentHandoffProps,
} from '@/components/assistant-ui/elements/agent-handoff';
import { cn } from '@/lib/utils';

/**
 * One item of the list (agent-run-card.md, Variants): an agent, an agent not created yet, a list delegation, or a
 * completed agent's report handoff.
 */
export type SubagentItem =
  ListedAgent | { kind: 'handoff'; key: string; handoff: AgentHandoffProps };

type ListedAgent = {
  key: string;
  status: AgentStatusView;
  name: string;
} & (
  | {
      kind: 'agent';
      /** On the name's link: the strip «Conversation agents» scrolls the feed to it (`focusFeedCard`). */
      agentId: string;
      href: string;
      model: string;
    }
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

export function SubagentList({
  items,
  className,
  ...props
}: Omit<ComponentProps<'ul'>, 'children'> & {
  items: readonly SubagentItem[];
}) {
  return (
    <ul
      data-slot="subagent-list"
      className={cn('flex w-full flex-col gap-1', className)}
      {...props}
    >
      {items.map((item) => (
        <li
          key={item.key}
          data-variant={item.kind}
          className="bg-card border-border group/item rounded-lg border"
        >
          {item.kind === 'handoff' ? (
            <AgentHandoff {...item.handoff} />
          ) : (
            <ListedAgentRow item={item} />
          )}
        </li>
      ))}
    </ul>
  );
}

function ListedAgentRow({ item }: { item: ListedAgent }) {
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2">
      <div className="flex h-5 min-w-0 items-center gap-2">
        <AgentStatus
          variant="icon"
          status={item.status}
          narrowHint={item.kind === 'agent' ? item.model : undefined}
          className="shrink-0"
        />
        {item.kind === 'agent' ? (
          <Link
            href={item.href}
            title={item.name}
            data-agent-id={item.agentId}
            className="text-foreground focus-visible:ring-ring -my-2 min-w-0 flex-1 truncate rounded-sm py-2 text-ui font-medium outline-none hover:underline focus-visible:ring-2"
          >
            {item.name}
          </Link>
        ) : (
          <span
            title={item.name}
            className="text-foreground min-w-0 flex-1 truncate text-ui font-medium"
          >
            {item.name}
          </span>
        )}
        {item.kind === 'agent' && (
          <span className="text-muted-foreground shrink-0 font-mono text-mono max-[30rem]:sr-only max-[30rem]:group-focus-within/item:not-sr-only">
            {item.model}
          </span>
        )}
        {item.kind === 'delegation' && (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-caption tabular-nums">
            {item.count}
          </span>
        )}
      </div>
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
