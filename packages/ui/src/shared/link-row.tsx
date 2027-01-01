import type { ReactNode } from 'react';

import { Skeleton } from '../elements';
import { cn } from '../lib';

import { ShellLink } from './shell-link';

const ROW = 'border-b border-border last:border-b-0';

const ROW_BOX =
  'flex w-full min-w-0 flex-col justify-center gap-0.5 px-1 py-2 text-start touch:min-h-10';

const ROW_TARGET = cn(ROW_BOX, 'rounded-sm hover:bg-state-hover focus-inset');

/** A row of a list that leads to its record: the whole row is the link. */
export function LinkRow({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <li className={ROW}>
      <ShellLink href={href} className={ROW_TARGET}>
        {children}
      </ShellLink>
    </li>
  );
}

/** The same row where there is nothing to open. */
export function PlainRow({ children }: { children: ReactNode }) {
  return <li className={cn(ROW, ROW_BOX)}>{children}</li>;
}

/** The same row that opens its record in place. */
export function ButtonRow({
  onClick,
  children,
}: {
  onClick: (button: HTMLElement) => void;
  children: ReactNode;
}) {
  return (
    <li className={ROW}>
      <button
        type="button"
        onClick={(event) => onClick(event.currentTarget)}
        className={ROW_TARGET}
      >
        {children}
      </button>
    </li>
  );
}

/** Two rows of the list while it is read. */
export function LinkRowsSkeleton() {
  return (
    <div aria-busy className="flex flex-col">
      {['w-1/3', 'w-1/2'].map((width) => (
        <div
          key={width}
          aria-hidden
          className="flex flex-col gap-2 border-b border-border px-1 py-2.5 last:border-b-0"
        >
          <Skeleton className={`h-4 ${width}`} />
          <Skeleton className="h-3 w-1/4" />
        </div>
      ))}
    </div>
  );
}
