'use client';

import {
  ChartPieIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CircleIcon,
  CircleSlashIcon,
  CircleXIcon,
  ContrastIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { ActivityStatus, TrackerTaskStatus } from '@overture-os/contracts';

import { FadeSlot } from '../../status-glyph';
import { cn } from '../../utils';

/** A status of a task of the user or of an activity of the assistant. */
export type ShownStatus = TrackerTaskStatus | ActivityStatus;

type StatusLook = { Icon: LucideIcon; tone: string };

/**
 * One circle per status, told apart by its fill or sign. The icon set has no circle filled by a half or by three
 * quarters: "In progress" takes `Contrast`, "In review" the pie with a quarter out.
 */
const STATUS_LOOK: Record<ShownStatus, StatusLook> = {
  todo: { Icon: CircleIcon, tone: 'text-muted-foreground' },
  in_progress: { Icon: ContrastIcon, tone: 'text-info' },
  in_review: { Icon: ChartPieIcon, tone: 'text-success' },
  needs_decision: { Icon: CircleHelpIcon, tone: 'text-approval' },
  done: { Icon: CircleCheckIcon, tone: 'text-success' },
  failed: { Icon: CircleXIcon, tone: 'text-destructive' },
  cancelled: { Icon: CircleSlashIcon, tone: 'text-muted-foreground' },
};

const toneTransition = 'transition-colors duration-(--duration-fast)';

/** The status's icon in its fixed slot, cross-fading on a change; decorative. */
export function TrackerStatusGlyph({ status }: { status: ShownStatus }) {
  const { Icon, tone } = STATUS_LOOK[status];
  return (
    <FadeSlot swapKey={status} className={cn(tone, toneTransition)}>
      <Icon aria-hidden className="size-3.5" />
    </FadeSlot>
  );
}

/** A task's status: the icon and its word. */
export function TrackerStatusLabel({ status }: { status: TrackerTaskStatus }) {
  const t = useTranslations('tracker.status');
  return (
    <span className="flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
      <TrackerStatusGlyph status={status} />
      {t(status)}
    </span>
  );
}
