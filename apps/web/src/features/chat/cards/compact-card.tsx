'use client';

import { useId } from 'react';
import { LoaderCircle, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { Button } from '@/components/ui/button';
import { useShellServices } from '@/features/shell/shell-actions';
import { WORKSPACE_ID } from '@/features/shell/workspace/workspace-panel';
import { cn } from '@/lib/utils';

/** compact-card.md, States: the work is going on, the item is gone, a document stayed in the source conversation. */
export type CompactCardState = 'default' | 'working' | 'gone' | 'inBranch';

/** «Открыть» of a compact card: gets the button and the name the card shows, which the tab keeps for its pill (KD-4). */
export type OpenCard = ((button: HTMLElement, name: string) => void) | null;

export type CompactCardProps = {
  Icon: LucideIcon;
  name: string;
  /** The line about the item; null while it is not known yet. */
  line: string | null;
  state?: CompactCardState;
  /** «Открыть»: opens the item's tab; null — the card has no «Открыть» (in a branch). */
  onOpen: OpenCard;
  /** A kind's own name of «Открыть» (schedule-card.md, Accessibility); MC-6 otherwise. */
  openLabel?: string;
};

/**
 * The compact card (compact-card.md; feed-widgets FW-04): the kind's icon, the item's name and one line about it, and
 * «Открыть», which opens the full view as a tab of the panel. Two lines, one height whatever the state.
 */
export function CompactCard({
  Icon,
  name,
  line,
  state = 'default',
  onOpen,
  openLabel,
}: CompactCardProps) {
  const t = useTranslations('chat.compactCard');
  const { panel } = useShellServices();
  const panelOpen = useStore(panel, (s) => s.open);
  const lineId = useId();
  const muted = state === 'gone';
  return (
    <div
      role="group"
      aria-label={name}
      aria-describedby={line === null ? undefined : lineId}
      data-slot="compact-card"
      data-state={state}
      className="bg-card text-card-foreground flex w-full min-w-0 flex-col rounded-lg border px-3 py-2"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
        <span
          title={name}
          className={cn(
            'min-w-0 flex-1 truncate text-sm font-medium',
            muted ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {name}
        </span>
        {onOpen !== null && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 touch:h-9"
            aria-label={openLabel ?? t('openLabel', { name })}
            aria-controls={panelOpen ? WORKSPACE_ID : undefined}
            onClick={(event) => onOpen(event.currentTarget, name)}
          >
            {t('open')}
          </Button>
        )}
      </div>
      <p
        id={lineId}
        title={line ?? undefined}
        className="text-muted-foreground flex min-h-[18px] min-w-0 items-center gap-1 ps-6 text-xs"
      >
        {state === 'working' && (
          <LoaderCircle
            aria-hidden
            className="size-3.5 shrink-0 animate-spin"
          />
        )}
        <span
          className={cn('min-w-0 truncate', state === 'working' && 'shimmer')}
        >
          {line}
        </span>
      </p>
    </div>
  );
}
