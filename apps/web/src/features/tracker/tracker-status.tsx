'use client';

import {
  ChartPieIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CircleIcon,
  CircleSlashIcon,
  ContrastIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  TrackerTaskStatusSchema,
  type TrackerTaskStatus,
} from '@overture-os/contracts';
import { FadeSlot } from '@/components/agent-status';
import { buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** The statuses from the start of the work to its end: the order of the menu and of the list's filter. */
export const TRACKER_STATUSES = TrackerTaskStatusSchema.options;

/** Hover time before the icon variant shows its label (tracker-status.md, States). */
const ICON_HINT_DELAY_MS = 500;

type StatusLook = { Icon: LucideIcon; tone: string };

/**
 * tracker-status.md, States: one circle per status, told apart by its fill or sign. The icon set has no circle
 * filled by a half or by three quarters: "In progress" takes `Contrast`, "In review" the pie with a quarter out.
 */
const STATUS_LOOK: Record<TrackerTaskStatus, StatusLook> = {
  todo: { Icon: CircleIcon, tone: 'text-muted-foreground' },
  in_progress: { Icon: ContrastIcon, tone: 'text-info' },
  in_review: { Icon: ChartPieIcon, tone: 'text-success' },
  needs_decision: { Icon: CircleHelpIcon, tone: 'text-approval' },
  done: { Icon: CircleCheckIcon, tone: 'text-success' },
  cancelled: { Icon: CircleSlashIcon, tone: 'text-muted-foreground' },
};

const toneTransition = 'transition-colors duration-(--duration-fast)';

/** The status's icon in its fixed slot, cross-fading on a change; decorative. */
export function TrackerStatusGlyph({ status }: { status: TrackerTaskStatus }) {
  const { Icon, tone } = STATUS_LOOK[status];
  return (
    <FadeSlot swapKey={status} className={cn(tone, toneTransition)}>
      <Icon aria-hidden className="size-3.5" />
    </FadeSlot>
  );
}

/**
 * A decorative icon in a list row or a card with its hint after a hover of 500 ms (tracker-status.md,
 * tracker-fields.md): the row's link says the same in its name.
 */
export function TrackerHint({
  hint,
  children,
}: {
  hint: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={ICON_HINT_DELAY_MS}
        render={
          <span aria-hidden className="inline-flex h-5 shrink-0 items-center" />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

/** The icon variant (a row of the tracker's list): the icon alone, its label as the delayed hover hint. */
export function TrackerStatusIcon({ status }: { status: TrackerTaskStatus }) {
  const t = useTranslations('tracker.status');
  return (
    <TrackerHint hint={t(status)}>
      <TrackerStatusGlyph status={status} />
    </TrackerHint>
  );
}

/** One item of a tracker value menu: its value, label and icon. */
export type TrackerMenuItem<V extends string> = {
  value: V;
  label: string;
  glyph: ReactNode;
};

/**
 * The tracker's value menu (tracker-extras KD-4): a `ghost` `sm` menu button with the current value's icon, its
 * label and a chevron, and a menu of radio items in order with a check at the current one. `saving` — the new value
 * stands on the button, the chevron turns into a spinner and the button is unavailable. Picking the current value
 * does nothing. The status of the task's header and the priority of its properties take it.
 */
export function TrackerValueMenu<V extends string>({
  items,
  value,
  name,
  saving,
  tone,
  onSelect,
}: {
  items: readonly TrackerMenuItem<V>[];
  value: V;
  /** The button's accessible name, e.g. "Status: In progress". */
  name: string;
  saving: boolean;
  /** The colour role of the button's icon and label. */
  tone?: string;
  onSelect: (value: V) => void;
}) {
  const current = items.find((item) => item.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={saving}
        aria-label={name}
        className={buttonVariants({
          variant: 'ghost',
          size: 'sm',
          className: cn('shrink-0', tone),
        })}
      >
        {current?.glyph}
        <span>{current?.label}</span>
        {saving ? (
          <LoaderCircleIcon
            aria-hidden
            className="animate-spin text-muted-foreground"
          />
        ) : (
          <ChevronDownIcon aria-hidden className="text-muted-foreground" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-48">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const picked = items.find((item) => item.value === next);
            if (picked !== undefined && picked.value !== value)
              onSelect(picked.value);
          }}
        >
          {items.map((item) => (
            <DropdownMenuRadioItem key={item.value} value={item.value}>
              {item.glyph}
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The choice variant (the task's header): "Status: {label}" over the six statuses. */
export function TrackerStatusSelect({
  status,
  saving,
  onSelect,
}: {
  status: TrackerTaskStatus;
  saving: boolean;
  onSelect: (status: TrackerTaskStatus) => void;
}) {
  const t = useTranslations('tracker');
  return (
    <TrackerValueMenu
      items={TRACKER_STATUSES.map((value) => ({
        value,
        label: t(`status.${value}`),
        glyph: <TrackerStatusGlyph status={value} />,
      }))}
      value={status}
      name={t('task.statusButton', { status: t(`status.${status}`) })}
      saving={saving}
      tone={STATUS_LOOK[status].tone}
      onSelect={onSelect}
    />
  );
}
