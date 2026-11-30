import { ChevronDownIcon } from 'lucide-react';

/**
 * A borderless row of the feed — a tool call, a group, reasoning, a run's steps (tool-call.md, agent-run-card.md):
 * 13 / 20 px text with 2 px above and below, `--muted-foreground` until hover, focus or open; no fill.
 */
export const TIMELINE_ROW_CLASS =
  'group/trigger focus-inset text-muted-foreground hover:text-foreground focus-visible:text-foreground data-panel-open:text-foreground flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-start text-sm leading-5 transition-colors duration-(--duration-fast) hover:duration-0 touch:min-h-9';

/** The block an open row shows under itself (tool-call.md, parts 7–9). */
export const DETAIL_BLOCK_CLASS =
  'bg-surface-raised mt-0.5 mb-1 flex flex-col gap-2 rounded-lg border p-3';

/** The chevron after a row's text: shown under hover, focus and while open, turned 180° while open. */
export function TimelineChevron() {
  return (
    <ChevronDownIcon
      aria-hidden
      data-slot="timeline-chevron"
      className="text-subtle-foreground size-3 shrink-0 opacity-0 transition-[opacity,rotate] duration-(--duration-normal) ease-(--ease-out) group-hover/trigger:opacity-100 group-focus-visible/trigger:opacity-100 group-data-panel-open/trigger:rotate-180 group-data-panel-open/trigger:opacity-100 touch:opacity-100"
    />
  );
}
