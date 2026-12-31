'use client';

import { CircleDashedIcon, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { cn } from '../lib';

/** One turn of a working icon (foundations, Motion: one turn per second). */
const SPIN_PERIOD_MS = 1000;

/**
 * Starts every spinner at the phase the page clock is in, so all working icons on screen turn together
 * whenever each of them mounted. A ref callback, not a style prop: the server has another clock.
 */
function alignSpinPhase(element: SVGSVGElement | null): void {
  if (element === null) return;

  element.style.animationDelay = `-${Math.round(performance.now() % SPIN_PERIOD_MS)}ms`;
}

/**
 * The status icon in its fixed 16 px slot. Spinning icons share one phase; under reduced motion a static
 * `CircleDashed` replaces the spin. Exported for the tool-call block, which spins the same way.
 */
export function StatusGlyph({
  Icon,
  spinning,
}: {
  Icon: LucideIcon;
  spinning: boolean;
}) {
  if (!spinning) return <Icon aria-hidden className="size-3.5" />;

  return (
    <>
      <Icon
        aria-hidden
        ref={alignSpinPhase}
        className="size-3.5 animate-spin motion-reduce:hidden"
      />
      <CircleDashedIcon
        aria-hidden
        className="hidden size-3.5 motion-reduce:block"
      />
    </>
  );
}

/** The classes of a glyph whose tone changes. */
export const toneTransition = 'transition-colors duration-(--duration-fast)';

/**
 * Cross-fades the slot content when the key changes after mount (150 ms, foundations: status change);
 * the first render does not fade, and reduced motion swaps at once.
 */
export function FadeSlot({
  swapKey,
  className,
  children,
}: {
  swapKey: string;
  className?: string;
  children: ReactNode;
}) {
  const [shown, setShown] = useState({ key: swapKey, changed: false });
  if (shown.key !== swapKey) setShown({ key: swapKey, changed: true });

  return (
    <span
      key={swapKey}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center',
        shown.changed && 'animate-in fade-in-0 duration-(--duration-fast)',
        className,
      )}
    >
      {children}
    </span>
  );
}
