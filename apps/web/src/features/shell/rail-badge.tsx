import { awaitingLabel } from '@/lib/agent-format';
import { cn } from '@/lib/utils';

/** The counter's fill (design system, rail-button → «Счётчик»): waiting decisions on "Agents", needed action on the bell. */
const BADGE_TONE = {
  approval: 'bg-approval',
  neutral: 'bg-foreground',
} as const;

/**
 * A rail button's counter (design system, rail-button → «Счётчик»): over 99 — «99+», cut out of the button by a ring
 * of the frame tone; it changes in place, without animation.
 */
export function RailBadge({
  count,
  tone,
}: {
  count: number;
  tone: keyof typeof BADGE_TONE;
}) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-1 -right-1 rounded-full bg-frame p-[1.5px]"
    >
      <span
        className={cn(
          'flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-micro leading-none font-semibold text-background tabular-nums',
          BADGE_TONE[tone],
        )}
      >
        {awaitingLabel(count)}
      </span>
    </span>
  );
}
