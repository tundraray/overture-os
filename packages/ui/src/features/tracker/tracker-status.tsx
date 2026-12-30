'use client';

import {
  ChartPieIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CircleIcon,
  CircleSlashIcon,
  CircleXIcon,
  ContrastIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  TrackerTaskStatusSchema,
  type ActivityStatus,
  type TrackerTaskStatus,
} from '@overture-os/contracts';

import { buttonVariants } from '../../button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { FadeSlot } from '../../status-glyph';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { cn } from '../../utils';

/** The statuses from the start of the work to its end: the order of the menu and of the list's filter. */
export const TRACKER_STATUSES = TrackerTaskStatusSchema.options;

/** Hover time before the icon variant shows its label (tracker-status.md, States). */
const ICON_HINT_DELAY_MS = 500;

/** A status of a task of the user or of an activity of the assistant. */
export type ShownStatus = TrackerTaskStatus | ActivityStatus;

type StatusLook = { Icon: LucideIcon; tone: string };

/**
 * tracker-status.md, States: one circle per status, told apart by its fill or sign. The icon set has no circle
 * filled by a half or by three quarters: "In progress" takes `Contrast`, "In review" the pie with a quarter out.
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
 * The tracker's value menu (tracker-extras KD-4): a menu of radio items in order with a check at the current one,
 * under one of two triggers. `choice` — a `ghost` `sm` button with the current value's icon, its label and a chevron;
 * `button` — an icon button 24 × 24 (36 × 36 under a coarse pointer) with the icon alone and the label as its hint
 * (tracker-status.md, «Кнопка»). `saving` — the new value stands on the button and a spinner takes the chevron's
 * place, or the icon's on the icon button. The choice is unavailable meanwhile; the icon button stays focusable,
 * busy, so focus can stay on it while its card moves (tracker-extras DD §Risks). Picking the current value, or any
 * value while saving, does nothing. The task's header status, the properties' priority and the board card's status
 * take it.
 */
export function TrackerValueMenu<V extends string>({
  items,
  value,
  name,
  saving,
  tone,
  look = 'choice',
  onSelect,
}: {
  items: readonly TrackerMenuItem<V>[];
  value: V;
  /** The button's accessible name, e.g. "Status: In progress". */
  name: string;
  saving: boolean;
  /** The colour role of the button's icon and label. */
  tone?: string;
  look?: 'choice' | 'button';
  onSelect: (value: V) => void;
}) {
  const current = items.find((item) => item.value === value);
  const spinner = (
    <LoaderCircleIcon
      aria-hidden
      className="animate-spin text-muted-foreground"
    />
  );
  return (
    <DropdownMenu>
      {look === 'choice' ? (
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
            spinner
          ) : (
            <ChevronDownIcon aria-hidden className="text-muted-foreground" />
          )}
        </DropdownMenuTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger
            delay={ICON_HINT_DELAY_MS}
            render={
              <DropdownMenuTrigger
                aria-label={name}
                aria-busy={saving || undefined}
                className={buttonVariants({
                  variant: 'ghost',
                  size: 'icon-sm',
                  className: cn(
                    'size-6 shrink-0 pointer-coarse:size-9 [&_svg]:size-3.5',
                    tone,
                  ),
                })}
              />
            }
          >
            {saving ? spinner : current?.glyph}
          </TooltipTrigger>
          <TooltipContent>{current?.label}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenuContent align="start" className="w-auto min-w-48">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const picked = items.find((item) => item.value === next);
            if (picked !== undefined && picked.value !== value && !saving)
              onSelect(picked.value);
          }}
        >
          {items.map((item) => (
            // A radio item keeps the menu open by default; a pick closes it, and focus returns to the trigger.
            <DropdownMenuRadioItem
              key={item.value}
              value={item.value}
              closeOnClick
            >
              {item.glyph}
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The task's status over the six statuses, "Status: {label}": the choice variant in the task's header, the button
 * variant on a board card (tracker-status.md).
 */
export function TrackerStatusSelect({
  status,
  saving,
  look,
  onSelect,
}: {
  status: TrackerTaskStatus;
  saving: boolean;
  look?: 'choice' | 'button';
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
      look={look}
      onSelect={onSelect}
    />
  );
}
