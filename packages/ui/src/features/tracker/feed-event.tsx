import type { ReactNode } from 'react';

/** An event of a feed: one Caption line, its icon, what happened if a word says it, and the time at its end. */
export function FeedEvent({
  time,
  icon,
  children,
}: {
  time: string;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <p className="flex items-start gap-1 pt-2 text-caption text-muted-foreground first:pt-0">
      {icon}
      <span>
        {children !== undefined && <>{children} · </>}
        <span className="tabular-nums">{time}</span>
      </span>
    </p>
  );
}
