'use client';

import { useState, type KeyboardEvent } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { CalendarDaysIcon } from 'lucide-react';
import { ru } from 'react-day-picker/locale';
import type { FormField } from '@overture-os/contracts';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { SELECT_TRIGGER } from '@/components/ui/select';
import { localDate } from '@/i18n/formats';
import { cn } from '@/lib/utils';
import { formatFormDate } from './answer-text';
import { FIELD_SURFACE, type FieldInputProps } from './form-fields';

type DateFormField = Extract<FormField, { kind: 'date' }>;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The calendar day of a form date as a local `Date`, the calendar's own kind of day; null when it names none. */
function dayOf(value: string | undefined): Date | undefined {
  const match =
    value === undefined ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match === null) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * A date field (question-card.md, «Виды полей», «Дата»): a button 200 px wide (240 px with time) with the date by the
 * language's rules and the calendar icon; click, Enter, Space or Alt+↓ open the month's calendar in a popover. Days
 * outside the field's bounds are unavailable. With time, an «hh:mm» field stands under the calendar and picking a day
 * keeps the popover open; an optional field has «Clear» at the bottom.
 */
export function DateField({
  field,
  id,
  describedBy,
  invalid,
  disabled,
  value,
  onChange,
  onBlur,
}: FieldInputProps<string> & { field: DateFormField }) {
  const t = useTranslations('agents.question');
  const format = useFormatter();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const day = dayOf(value);
  const min = dayOf(field.min);
  const max = dayOf(field.max);
  const time = field.withTime ? value.slice(11, 16) : '';
  const [timeText, setTimeText] = useState(time);
  const shown =
    value === '' ? null : formatFormDate(format, value, field.withTime);

  const change = (nextDay: Date | undefined, nextTime: string): void => {
    if (nextDay === undefined) return onChange('');
    const date = localDate(nextDay);
    onChange(field.withTime ? `${date}T${nextTime || '00:00'}` : date);
  };
  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onBlur();
      }}
    >
      <PopoverPrimitive.Trigger
        id={id}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-required={field.required || undefined}
        aria-label={t('dateValue', {
          label: field.label,
          value: shown ?? t('pickDate'),
        })}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          SELECT_TRIGGER,
          FIELD_SURFACE,
          'h-9 tabular-nums',
          field.withTime ? 'w-60' : 'w-50',
        )}
      >
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-left',
            shown === null && 'text-muted-foreground',
          )}
        >
          {shown ?? t('pickDate')}
        </span>
        <CalendarDaysIcon
          aria-hidden
          className="text-muted-foreground size-4"
        />
      </PopoverPrimitive.Trigger>
      <PopoverContent align="start" className="w-auto gap-2 p-2">
        <Calendar
          mode="single"
          autoFocus
          locale={locale === 'ru' ? ru : undefined}
          selected={day}
          defaultMonth={day ?? min ?? max}
          disabled={[
            ...(min === undefined ? [] : [{ before: min }]),
            ...(max === undefined ? [] : [{ after: max }]),
          ]}
          onSelect={(next) => {
            change(next, timeText);
            if (!field.withTime) setOpen(false);
          }}
        />
        {field.withTime && (
          <Input
            inputMode="numeric"
            aria-label={t('timePlaceholder')}
            placeholder={t('timePlaceholder')}
            value={timeText}
            maxLength={5}
            onChange={(event) => {
              const next = event.target.value;
              setTimeText(next);
              if (TIME.test(next)) change(day, next);
            }}
            className={cn(FIELD_SURFACE, 'w-24 tabular-nums')}
          />
        )}
        {!field.required && value !== '' && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => {
              setTimeText('');
              onChange('');
              setOpen(false);
            }}
          >
            {t('clear')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
