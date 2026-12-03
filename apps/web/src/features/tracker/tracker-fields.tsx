'use client';

import { useId, useState } from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import {
  CalendarIcon,
  ChevronDownIcon,
  ClockAlertIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  MinusIcon,
  SquareExclamationPointIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  TrackerTaskPrioritySchema,
  type TrackerSubtaskCounts,
  type TrackerTaskPriority,
} from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { formatDay, localDate } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import { TrackerHint, TrackerValueMenu } from './tracker-status';

/** The priorities from "None" to "Urgent": the order of the menu (tracker-fields.md, Content Rules). */
const TRACKER_PRIORITIES = TrackerTaskPrioritySchema.options;

/** How many of the three bars each level fills (tracker-fields.md, Anatomy). */
const PRIORITY_BARS: Record<'low' | 'medium' | 'high', number> = {
  low: 1,
  medium: 2,
  high: 3,
};

/** The bars' heights in the 16-unit box, low to high. */
const BAR_HEIGHTS = [5, 8, 11];

/**
 * The priority's icon in a 14 px slot, told apart by its form, not its colour: a dash for "None", one to three
 * filled bars, a square with an exclamation mark for "Urgent" in `--foreground`. Decorative.
 */
function TrackerPriorityGlyph({
  priority,
}: {
  priority: TrackerTaskPriority;
}) {
  if (priority === 'none')
    return <MinusIcon aria-hidden className="size-3.5 text-muted-foreground" />;
  if (priority === 'urgent')
    return (
      <SquareExclamationPointIcon
        aria-hidden
        className="size-3.5 text-foreground"
      />
    );
  const filled = PRIORITY_BARS[priority];
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0 text-muted-foreground"
    >
      {BAR_HEIGHTS.map((height, index) => (
        <rect
          key={height}
          x={1.5 + index * 5}
          y={13.5 - height}
          width={3}
          height={height}
          rx={0.75}
          fill="currentColor"
          opacity={index < filled ? 1 : 0.3}
        />
      ))}
    </svg>
  );
}

/** The icon variant in a row or a card: the icon with its label as the hint; no place for "None". */
export function TrackerPriorityIcon({
  priority,
}: {
  priority: TrackerTaskPriority;
}) {
  const t = useTranslations('tracker.priority');
  if (priority === 'none') return null;
  return (
    <TrackerHint hint={t(priority)}>
      <TrackerPriorityGlyph priority={priority} />
    </TrackerHint>
  );
}

/** The due date's icon and day in a row or a card; overdue — the alarm clock in `--destructive`. Decorative. */
export function TrackerDueIcon({
  dueDate,
  overdue,
}: {
  dueDate: string;
  overdue: boolean;
}) {
  const t = useTranslations('tracker.fields');
  const format = useFormatter();
  const due = (
    <span
      aria-hidden
      className={cn(
        'inline-flex items-center gap-1 text-xs leading-4 whitespace-nowrap tabular-nums',
        overdue ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {overdue ? (
        <ClockAlertIcon className="size-3.5 shrink-0" />
      ) : (
        <CalendarIcon className="size-3.5 shrink-0" />
      )}
      {formatDay(format, dueDate)}
    </span>
  );
  return overdue ? (
    <TrackerHint hint={t('overdueHint')}>{due}</TrackerHint>
  ) : (
    due
  );
}

/** The count of done subtasks "{done}/{total}"; nothing when no subtask counts. Decorative. */
export function TrackerSubtaskCount({
  counts,
}: {
  counts: TrackerSubtaskCounts;
}) {
  const t = useTranslations('tracker.fields');
  if (counts.total === 0) return null;
  return (
    <TrackerHint hint={t('subtasksHint', counts)}>
      <span className="inline-flex items-center gap-1 text-xs leading-4 text-muted-foreground tabular-nums">
        <ListChecksIcon className="size-3.5 shrink-0 text-subtle-foreground" />
        {counts.done}/{counts.total}
      </span>
    </TrackerHint>
  );
}

/** The choice variant of the priority in the task's properties: "Priority: {priority}" over the five levels. */
export function TrackerPrioritySelect({
  priority,
  saving,
  onSelect,
}: {
  priority: TrackerTaskPriority;
  saving: boolean;
  onSelect: (priority: TrackerTaskPriority) => void;
}) {
  const t = useTranslations('tracker');
  return (
    <TrackerValueMenu
      items={TRACKER_PRIORITIES.map((value) => ({
        value,
        label: t(`priority.${value}`),
        glyph: <TrackerPriorityGlyph priority={value} />,
      }))}
      value={priority}
      name={t('fields.priorityButton', {
        priority: t(`priority.${priority}`),
      })}
      saving={saving}
      onSelect={onSelect}
    />
  );
}

/**
 * The choice variant of the due date (tracker-fields.md): a `ghost` `sm` button with the day or "Not set" that opens
 * the due date's popover, a bottom sheet below 768 px. The date field starts at the due day, without one at today;
 * "Save" stays unavailable while the day is incomplete or empty, "Remove due date" shows only with a due day.
 */
export function TrackerDueSelect({
  dueDate,
  overdue,
  saving,
  onSave,
}: {
  dueDate: string | null;
  overdue: boolean;
  saving: boolean;
  /** `null` removes the due date. */
  onSave: (dueDate: string | null) => void;
}) {
  const t = useTranslations('tracker.fields');
  const format = useFormatter();
  const [draft, setDraft] = useState<string | null>(null);
  const fieldId = useId();
  const day = dueDate === null ? null : formatDay(format, dueDate);
  const name =
    day === null
      ? t('dueButtonNone')
      : overdue
        ? t('dueButtonOverdue', { date: day })
        : t('dueButton', { date: day });

  const save = (next: string | null): void => {
    setDraft(null);
    onSave(next);
  };

  return (
    <div className="flex flex-col items-start">
      <Popover
        open={draft !== null}
        onOpenChange={(open) =>
          setDraft(open ? (dueDate ?? localDate(new Date())) : null)
        }
      >
        <PopoverPrimitive.Trigger
          disabled={saving}
          aria-label={name}
          className={buttonVariants({
            variant: 'ghost',
            size: 'sm',
            className: cn('shrink-0', overdue && 'text-destructive'),
          })}
        >
          {overdue ? (
            <ClockAlertIcon aria-hidden />
          ) : (
            <CalendarIcon aria-hidden className="text-muted-foreground" />
          )}
          <span className="tabular-nums">{day ?? t('dueNone')}</span>
          {saving ? (
            <LoaderCircleIcon
              aria-hidden
              className="animate-spin text-muted-foreground"
            />
          ) : (
            <ChevronDownIcon aria-hidden className="text-muted-foreground" />
          )}
        </PopoverPrimitive.Trigger>
        <PopoverContent
          align="start"
          aria-label={t('due')}
          className="w-auto max-w-[calc(100vw-2rem)]"
        >
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (draft !== null && draft !== '') save(draft);
            }}
          >
            <span className="flex flex-col gap-1">
              <label
                htmlFor={fieldId}
                className={cn(CAPTION, 'text-muted-foreground')}
              >
                {t('due')}
              </label>
              <Input
                id={fieldId}
                type="date"
                autoFocus
                className="w-40 text-sm"
                value={draft ?? ''}
                onChange={(event) => setDraft(event.target.value)}
              />
            </span>
            <span className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={draft === null || draft === ''}
              >
                {t('dueSave')}
              </Button>
              {dueDate !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => save(null)}
                >
                  {t('dueClear')}
                </Button>
              )}
            </span>
          </form>
        </PopoverContent>
      </Popover>
      {overdue && (
        <span className={cn(CAPTION, 'px-2 text-destructive')}>
          {t('overdue')}
        </span>
      )}
    </div>
  );
}
