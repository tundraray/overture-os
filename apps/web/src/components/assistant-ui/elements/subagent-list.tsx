'use client';

// Copied from the assistant-ui registry item `elements-subagent-list` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of agent-run-card.md: the registry's `paper` surface and `mono` caption are our `--card` item and Mono text.
// Changed: the done/spinner pair is the item's `AgentStatus` icon; an agent's name opens its chat over the item's
// whole height and its model stands beside it — below 480 px in the status hint, for the screen reader and while the
// name has focus; the progress bar stays only on a list delegation's item, which shows its count in the model's place;
// a completed agent's report handoff is an item of the list in the same frame; the summary card (`showSummary`) is
// removed; `pct` of the registry's `range` lives here, its only caller.

import type { ComponentProps, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { AgentStatus, type AgentStatusView } from '@/components/agent-status';
import {
  AgentHandoff,
  type AgentHandoffProps,
} from '@/components/assistant-ui/elements/agent-handoff';
import type { OpenAgent } from '@/features/chat/feed/feed-context';
import { cn } from '@/lib/utils';

/**
 * One item of the list (agent-run-card.md, Variants): an agent, an agent not created yet, a list delegation, or a
 * completed agent's report handoff.
 */
export type SubagentItem =
  ListedAgent | { kind: 'handoff'; key: string; handoff: AgentHandoffProps };

/**
 * What stands right of an agent's name: its model in the feed's block, its run time and queue note in the Overview
 * (overview-widget.md, «Агенты»).
 */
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

export function SubagentList({
  items,
  onOpen,
  className,
  ...props
}: Omit<ComponentProps<'ul'>, 'children'> & {
  items: readonly SubagentItem[];
  /** Null where there is nowhere to open an agent's chat: the names are plain text. */
  onOpen: OpenAgent;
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
            <SubagentRow item={item} onOpen={onOpen} />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One agent of the list without the item's frame, which the list or the Overview's widget gives it: the status icon, the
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
  return (
    <div className={cn('flex flex-col gap-1.5 px-3 py-2', className)}>
      <div className="flex h-5 min-w-0 items-center gap-2">
        <AgentStatus
          variant="icon"
          status={item.status}
          narrowHint={aside?.kind === 'model' ? aside.model : undefined}
          className="shrink-0"
        />
        {item.kind === 'agent' && onOpen !== null ? (
          <button
            type="button"
            title={item.name}
            onClick={(event) => onOpen(item, event.currentTarget)}
            // The strip «Conversation agents» scrolls the feed to it (`focusFeedCard`).
            data-agent-id={aside?.kind === 'model' ? item.agentId : undefined}
            // The Overview's row says its status, time and note with the name (overview-widget.md, Accessibility).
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
        {aside?.kind === 'model' && (
          <span className="text-muted-foreground shrink-0 font-mono text-mono max-[30rem]:sr-only max-[30rem]:group-focus-within/item:not-sr-only">
            {aside.model}
          </span>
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
