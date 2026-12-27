'use client';

import { cn } from '@overture-os/ui';
import { useState, type ReactNode } from 'react';
import {
  CollapsibleContent,
  CollapsibleRoot,
} from '@/components/collapsible-root';

/**
 * The area of a feed card that shows what the agent is writing: its last lines, faded at the top, with no scroll of its
 * own; the screen reader reads the card's line instead. Once `content` is null it collapses in 150 ms, at once under
 * reduced motion, still showing the last content it drew.
 */
export function ArrivingArea<T>({
  content,
  className,
  children,
}: {
  content: T | null;
  className?: string;
  children: (content: T) => ReactNode;
}) {
  const [shown, setShown] = useState(content);
  if (content !== null && content !== shown) setShown(content);
  return (
    <CollapsibleRoot open={content !== null}>
      <CollapsibleContent className="data-closed:animate-collapsible-up overflow-hidden [--tw-duration:var(--duration-fast)] motion-reduce:animate-none">
        {shown !== null && (
          <div
            aria-hidden
            inert
            className={cn(
              'relative flex max-h-60 flex-col justify-end overflow-hidden md:max-h-80',
              className,
            )}
          >
            {children(shown)}
            <div className="from-card pointer-events-none absolute inset-x-0 top-0 h-6 bg-linear-to-b to-transparent" />
          </div>
        )}
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}
