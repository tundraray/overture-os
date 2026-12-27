import { cn } from '@overture-os/ui';
import { useState, type ReactNode } from 'react';
import { ChevronDownIcon, ClockIcon } from 'lucide-react';

import type { TrayEntry } from '@/features/chat/feed/to-feed';

export const VISIBLE_TRAY_ROWS = 3;

export const entryText = (
  { text, files }: Pick<TrayEntry, 'text' | 'files'>,
  count: string,
): string => (files === 0 ? text : text === '' ? count : `${text} · ${count}`);

export function useTrayDisclosure(folded: boolean) {
  const [unfolded, setUnfolded] = useState(false);
  return {
    expanded: !folded || unfolded,
    toggle: folded ? () => setUnfolded((value) => !value) : undefined,
  };
}

export function MessageTray({
  heading,
  expanded,
  toggle,
  children,
  ...region
}: ReturnType<typeof useTrayDisclosure> & {
  heading: string;
  'aria-label': string;
  'data-slot': string;
  'data-state'?: string;
  children: () => ReactNode;
}) {
  return (
    <section
      {...region}
      className="bg-muted flex w-full min-w-0 shrink-0 flex-col gap-1 rounded-lg border px-3 py-2"
    >
      {toggle ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="text-muted-foreground flex h-4 items-center gap-1.5 rounded-sm text-caption font-medium tabular-nums touch:h-10"
        >
          <ClockIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 text-start">{heading}</span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-3 shrink-0 transition-transform duration-(--duration-fast)',
              expanded && 'rotate-180',
            )}
          />
        </button>
      ) : (
        <p className="text-muted-foreground flex h-4 items-center gap-1.5 text-caption font-medium tabular-nums">
          <ClockIcon aria-hidden className="size-3.5 shrink-0" />
          {heading}
        </p>
      )}
      {expanded && children()}
    </section>
  );
}
