import { cn } from '@overture-os/ui';
import type { ReactNode } from 'react';

/**
 * One key as a plaque (shortcut-keys.md, «Плашка»): not interactive and hidden from a screen reader — the caller says
 * the shortcut in words or in `aria-keyshortcuts`.
 */
export function KeyPlate({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd
      aria-hidden
      className={cn(
        'flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-sm bg-muted px-1 font-sans text-caption text-muted-foreground tabular-nums',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
