'use client';

import {
  CircleCheckIcon,
  CircleHelpIcon,
  CircleIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  CircleXIcon,
  ContrastIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { ActivityStatus, TrackerTaskState } from '@overture-os/contracts';

import { FadeSlot } from '../../status-glyph';
import { cn } from '../../utils';

/** A state of a task of the user or a status of an activity of the assistant. */
type ShownStatus = TrackerTaskState | ActivityStatus;

type StatusLook = { Icon: LucideIcon; tone: string };

/** One round sign per status, told apart by its fill or mark. */
const STATUS_LOOK: Record<ShownStatus, StatusLook> = {
  waiting_for_you: { Icon: CircleHelpIcon, tone: 'text-approval' },
  in_progress: { Icon: ContrastIcon, tone: 'text-info' },
  needs_decision: { Icon: CircleHelpIcon, tone: 'text-approval' },
  done: { Icon: CircleCheckIcon, tone: 'text-success' },
  failed: { Icon: CircleXIcon, tone: 'text-destructive' },
  paused: { Icon: CirclePauseIcon, tone: 'text-muted-foreground' },
  scheduled: { Icon: CircleIcon, tone: 'text-muted-foreground' },
  not_scheduled: { Icon: CircleIcon, tone: 'text-muted-foreground' },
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

/** A task's state in the size of its line: the icon and its word; "Not scheduled" is the word alone. */
export function TaskStateLabel({ state }: { state: TrackerTaskState }) {
  const t = useTranslations('tracker.state');
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 align-bottom whitespace-nowrap',
        state === 'done' ? 'text-muted-foreground' : STATUS_LOOK[state].tone,
        toneTransition,
      )}
    >
      {state !== 'not_scheduled' && <TrackerStatusGlyph status={state} />}
      {t(state)}
    </span>
  );
}
