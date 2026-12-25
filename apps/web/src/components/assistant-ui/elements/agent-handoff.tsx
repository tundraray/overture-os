'use client';

// Copied from the assistant-ui registry item `elements-agent-handoff` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of agent-report.md, «Передача отчёта»: the registry's `field` pill is our `--muted` pill, its `mono` caption is
// Caption. Changed: a handoff is always settled — the agent has completed — so the `settled` prop and the in-transit
// look are removed, the `from` pill keeps its full colour and the «done» status icon stands left of it; the `carried`
// list is removed; the handoff is a collapsible row — collapsed it is the row and its meta line alone, open it shows the
// whole report — and the agent's chat opens from the `from` pill and the «Open chat» button.

import { useId, useState, type ReactNode } from 'react';
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
} from 'lucide-react';
import { AgentStatus } from '@/components/agent-status';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/collapsible-root';
import type { OpenAgent } from '@/features/chat/feed/feed-context';
import { cn } from '@/lib/utils';

const PILL =
  'bg-muted flex h-[22px] min-w-0 items-center gap-1.5 rounded-full px-2 text-caption';

/** A button inside the row stands above the row's toggle, which covers the whole row. */
const ROW_BUTTON =
  'focus-visible:ring-ring relative z-10 outline-none hover:underline focus-visible:ring-2';

export type AgentHandoffProps = {
  agentId: string;
  /** The agent's name: also its button's accessible name. */
  from: string;
  to: string;
  /** The whole report, shown while open. */
  report: ReactNode;
  meta: string;
  /** The toggle's accessible name. */
  toggleLabel: string;
  /** The visible text of the button that opens the agent's chat and its accessible name. */
  openLabel: string;
  openAriaLabel: string;
  /** The toggle's accessible description; the visible parts are hidden from the screen reader. */
  description: string;
};

/** A completed agent's report handoff: an item of the subagent list, which draws its frame. */
export function AgentHandoff({
  agentId,
  from,
  to,
  report,
  meta,
  toggleLabel,
  openLabel,
  openAriaLabel,
  description,
  onOpen,
}: AgentHandoffProps & {
  /** Null where there is nowhere to open the agent's chat: the name is plain text. */
  onOpen: OpenAgent;
}) {
  const descriptionId = useId();
  const [open, setOpen] = useState(false);
  const sender = (
    <>
      <BotIcon aria-hidden className="size-3.5 shrink-0" />
      <span title={from} className="min-w-0 truncate">
        {from}
      </span>
    </>
  );
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="agent-handoff"
      className="group control-transition hover:bg-state-hover relative flex w-full min-w-0 flex-col rounded-lg px-3 py-2 text-left"
    >
      {/* Read only as the toggle's description, not again in the reading order. */}
      <span id={descriptionId} hidden>
        {description}
      </span>
      <CollapsibleTrigger
        data-slot="agent-handoff-trigger"
        aria-label={toggleLabel}
        aria-describedby={descriptionId}
        className="focus-visible:ring-ring active:bg-state-active absolute inset-0 rounded-lg outline-none focus-visible:ring-2"
      />
      {/* The meta stands at the row's end and wraps under it when the row is narrow. */}
      <span className="flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-1.5">
          <span aria-hidden className="flex shrink-0">
            <AgentStatus variant="icon" status="completed" />
          </span>
          {onOpen === null ? (
            <span className={cn(PILL, 'text-foreground font-medium')}>
              {sender}
            </span>
          ) : (
            <button
              type="button"
              onClick={(event) =>
                onOpen({ agentId, name: from }, event.currentTarget)
              }
              className={cn(PILL, ROW_BUTTON, 'text-foreground font-medium')}
            >
              {sender}
            </button>
          )}
          <ArrowRightIcon
            aria-hidden
            className="text-subtle-foreground size-3.5 shrink-0"
          />
          <span
            aria-hidden
            className={cn(PILL, 'text-muted-foreground shrink-0')}
          >
            <BotIcon className="size-3.5 shrink-0" />
            {to}
          </span>
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-1.5">
          <span
            aria-hidden
            className="text-muted-foreground text-caption tabular-nums"
          >
            {meta}
          </span>
          {onOpen !== null && (
            <button
              type="button"
              aria-label={openAriaLabel}
              onClick={(event) =>
                onOpen({ agentId, name: from }, event.currentTarget)
              }
              className={cn(
                ROW_BUTTON,
                'text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 rounded-sm text-caption',
              )}
            >
              {/* Below 480 px the button is its icon alone, so the agent's name keeps its room. */}
              <span className="max-[30rem]:hidden">{openLabel}</span>
              <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" />
            </button>
          )}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'text-subtle-foreground size-3 shrink-0 opacity-0 transition-[opacity,rotate] duration-(--duration-normal) ease-(--ease-out) group-hover:opacity-100 group-has-focus-visible:opacity-100 touch:opacity-100',
              open && 'rotate-180 opacity-100',
            )}
          />
        </span>
      </span>
      <CollapsibleContent className="data-open:animate-collapsible-down data-closed:animate-collapsible-up relative z-10 mt-2 overflow-hidden ease-(--ease-out) [--tw-duration:var(--duration-normal)] motion-reduce:animate-none">
        {report}
      </CollapsibleContent>
    </Collapsible>
  );
}
