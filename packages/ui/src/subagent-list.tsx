'use client';

// Copied from the assistant-ui registry item `elements-subagent-list` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of agent-run-card.md: the registry's `paper` surface and `mono` caption are our `--card` item and Mono text.
// Changed: the done/spinner pair is the item's `AgentStatus` icon; an agent's name opens its chat over the item's
// whole height and its model stands beside it — in a row narrower than 448 px in the status hint and for the screen
// reader alone; the progress bar stays only on a list delegation's item, which shows its count in the model's place;
// a completed agent's report handoff is an item of the list in the same frame; the summary card (`showSummary`) is
// removed; `pct` of the registry's `range` lives here, its only caller.

import { cn } from './utils';
import type { ComponentProps } from 'react';
import { SubagentRow, type ListedAgent } from './subagent-row';
import { AgentHandoff, type AgentHandoffProps } from './agent-handoff';
import type { OpenAgent } from './subagent-row';

/**
 * One item of the list (agent-run-card.md, Variants): an agent, an agent not created yet, a list delegation, or a
 * completed agent's report handoff.
 */
export type SubagentItem =
  ListedAgent | { kind: 'handoff'; key: string; handoff: AgentHandoffProps };

/**
 * What stands right of an agent's name: its model in the feed's block, its run time and queue note in the tree
 * above the composer and in the Overview (overview-widget.md, «Агенты»).
 */
export function SubagentList({
  items,
  onOpen,
  className,
  ...props
}: Omit<ComponentProps<'ul'>, 'children'> & {
  items: readonly SubagentItem[];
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
          className="bg-card border-border rounded-lg border"
        >
          {item.kind === 'handoff' ? (
            <AgentHandoff {...item.handoff} onOpen={onOpen} />
          ) : (
            <SubagentRow item={item} onOpen={onOpen} />
          )}
        </li>
      ))}
    </ul>
  );
}
