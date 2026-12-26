import { awaitingLabel } from '@/lib/agent-format';

/**
 * The bell's counter (design system, rail-button → «Счётчик»): over 99 — «99+», cut out of the button by a ring
 * of the frame tone; it changes in place, without animation.
 */
export function RailBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-1 -right-1 rounded-full bg-frame p-[1.5px]"
    >
      <span className="flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-foreground px-1 text-micro leading-none font-semibold text-background tabular-nums">
        {awaitingLabel(count)}
      </span>
    </span>
  );
}
