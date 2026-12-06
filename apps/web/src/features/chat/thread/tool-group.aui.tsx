'use client';

import { useCallback, useRef, type ComponentProps } from 'react';
import { useScrollLock } from '@assistant-ui/react';
import { useTranslations } from 'next-intl';
import { StatusGlyph } from '@/components/agent-status';
import { LoaderCircleIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/collapsible-root';
import { TIMELINE_ROW_CLASS, TimelineChevron } from './timeline-row';

/** The duration of the row disclosure (foundations, Motion: 200 ms); the viewport's scroll is locked for it. */
const DISCLOSURE_MS = 200;

type ToolGroupRootProps = Omit<
  ComponentProps<typeof Collapsible>,
  'open' | 'onOpenChange'
> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The calls of one answer under one row (tool-call.md: a group of assistant-ui). */
function ToolGroupRoot({
  className,
  onOpenChange,
  ...props
}: ToolGroupRootProps) {
  const collapsibleRef = useRef<HTMLDivElement>(null);
  const lockScroll = useScrollLock(collapsibleRef, DISCLOSURE_MS);
  const handleOpenChange = useCallback(
    (open: boolean) => {
      lockScroll();
      onOpenChange(open);
    },
    [lockScroll, onOpenChange],
  );

  return (
    <Collapsible
      ref={collapsibleRef}
      data-slot="tool-group-root"
      onOpenChange={handleOpenChange}
      className={cn('w-full', className)}
      {...props}
    />
  );
}

function ToolGroupTrigger({
  count,
  active,
}: {
  count: number;
  active: boolean;
}) {
  const t = useTranslations('formats');
  return (
    <CollapsibleTrigger
      data-slot="tool-group-trigger"
      className={TIMELINE_ROW_CLASS}
    >
      {active && (
        <span className="text-info inline-flex size-4 shrink-0 items-center justify-center">
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        </span>
      )}
      <span
        data-slot="tool-group-trigger-label"
        className={cn('min-w-0 truncate', active && 'shimmer')}
      >
        {t('toolCallCount', { count })}
      </span>
      <TimelineChevron />
    </CollapsibleTrigger>
  );
}

/** The group's calls along the answer's guide line, 0 px apart (tool-call.md). */
function ToolGroupContent({
  children,
}: Pick<ComponentProps<typeof CollapsibleContent>, 'children'>) {
  return (
    <CollapsibleContent
      data-slot="tool-group-content"
      className="data-open:animate-collapsible-down data-closed:animate-collapsible-up overflow-hidden ease-(--ease-out) [--tw-duration:var(--duration-normal)] data-closed:pointer-events-none"
    >
      <div className="guide-line flex flex-col">{children}</div>
    </CollapsibleContent>
  );
}

export { ToolGroupRoot, ToolGroupTrigger, ToolGroupContent };
