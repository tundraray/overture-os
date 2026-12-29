'use client';

import { useId, useMemo, useState } from 'react';

import { useFormatter, useTranslations } from 'use-intl';
import {
  SCHEDULE_EVERY_HOURS_MAX,
  ScheduleNextRunRequestSchema,
  SchedulesErrorCodeSchema,
  type ScheduleRule,
} from '@overture-os/contracts';

import { useReadErrors } from './read-errors';
import { useResource } from './use-resource';
import { isApiRequestError, schedulesApi } from '@overture-os/client';
import { Input } from './input';
import { defaultOnce, parseTime, utcOffset } from './send-later-terms';
import { OnceFields, TimeInput } from './once-fields';
import { cn } from './utils';
import {
  Combobox,
  ComboboxDropdown,
  ComboboxInput,
  ComboboxOption,
} from './combobox';
import { useDebouncedValue } from './use-debounced-value';
import { Segments } from './segments';
import { CAPTION } from './documents/form-parts';
import { formats, type Formatter } from './formats';

/**
 * "When" and "Time zone" of the schedule dialog (schedule-rule.md): the kind of rule, its parameters, the
 * preview of the next run from the server and the time zone the rule runs in.
 */

type RuleKind = ScheduleRule['kind'];

const KINDS: readonly RuleKind[] = ['once', 'daily', 'weekdays', 'every_hours'];

/** ISO days 1–7 by their catalogue key: the week starts on Monday. */
export const DAYS = [
  [1, 'mon'],
  [2, 'tue'],
  [3, 'wed'],
  [4, 'thu'],
  [5, 'fri'],
  [6, 'sat'],
  [7, 'sun'],
] as const;

/** The preview asks the server once typing has paused (schedule-rule.md, Accessibility). */
const PREVIEW_DELAY_MS = 400;

/**
 * The values of every kind, so switching kinds keeps what was typed (schedule-rule.md, Variants). Times are
 * `HH:MM`, the date `YYYY-MM-DD`, the hours as typed.
 */
export type RuleDraft = {
  kind: RuleKind;
  once: { date: string; time: string };
  daily: { time: string };
  weekdays: { days: readonly number[]; time: string };
  every_hours: { hours: string };
};

/** Why the rule cannot be saved; the catalogue key of its MC-3 text. */
export type RuleError = 'past' | 'noDays' | 'hours' | 'time';

/** Defaults of schedule-rule.md: "On weekdays" Mon–Fri 09:00; "Once" tomorrow at this hour rounded up. */
export function defaultRuleDraft(now: Date): RuleDraft {
  return {
    kind: 'weekdays',
    once: defaultOnce(now),
    daily: { time: '09:00' },
    weekdays: { days: [1, 2, 3, 4, 5], time: '09:00' },
    every_hours: { hours: '1' },
  };
}

/** A saved rule in its kind's place, the other kinds at their defaults. */
export function ruleDraftOf(rule: ScheduleRule, now: Date): RuleDraft {
  const draft = { ...defaultRuleDraft(now), kind: rule.kind };
  switch (rule.kind) {
    case 'once':
      return { ...draft, once: { date: rule.date, time: rule.time } };
    case 'daily':
      return { ...draft, daily: { time: rule.time } };
    case 'weekdays':
      return { ...draft, weekdays: { days: rule.days, time: rule.time } };
    case 'every_hours':
      return { ...draft, every_hours: { hours: String(rule.hours) } };
  }
}

/**
 * The rule the draft makes, or why it cannot be saved (schedule-rule.md, error). A `once` in the past is
 * the server's call (KD-7): see `isPastRefusal`.
 */
export function checkRule(
  draft: RuleDraft,
): { rule: ScheduleRule } | { error: RuleError } {
  switch (draft.kind) {
    case 'once': {
      const time = parseTime(draft.once.time);
      return time === null
        ? { error: 'time' }
        : { rule: { kind: 'once', date: draft.once.date, time } };
    }
    case 'daily': {
      const time = parseTime(draft.daily.time);
      return time === null
        ? { error: 'time' }
        : { rule: { kind: 'daily', time } };
    }
    case 'weekdays': {
      const { days } = draft.weekdays;
      const time = parseTime(draft.weekdays.time);
      if (days.length === 0) return { error: 'noDays' };
      return time === null
        ? { error: 'time' }
        : {
            rule: {
              kind: 'weekdays',
              days: [...days].sort((a, b) => a - b),
              time,
            },
          };
    }
    case 'every_hours': {
      const { hours } = draft.every_hours;
      return /^\d+$/.test(hours) &&
        Number(hours) >= 1 &&
        Number(hours) <= SCHEDULE_EVERY_HOURS_MAX
        ? { rule: { kind: 'every_hours', hours: Number(hours) } }
        : { error: 'hours' };
    }
  }
}

/** The server refused a `once` rule because its moment has passed: 400 `VALIDATION_FAILED` (KD-7). */
export const isPastRefusal = (rule: ScheduleRule, error: unknown): boolean =>
  rule.kind === 'once' &&
  isApiRequestError(error) &&
  error.status === 400 &&
  error.code === SchedulesErrorCodeSchema.enum.VALIDATION_FAILED;

/** A run's day and time as the schedule's zone reads it: "Nov 26, 09:00". */
export function formatRunTime(
  format: Formatter,
  at: string,
  timeZone: string,
): string {
  return format.dateTime(new Date(at), {
    ...formats.dateTime.dayTime,
    timeZone,
  });
}

export type ScheduleRuleFieldProps = {
  draft: RuleDraft;
  onChange: (draft: RuleDraft) => void;
  /** The chosen zone: the browser's for a new schedule, the saved one's own for an edit to start with. */
  timeZone: string;
  onTimeZoneChange: (timeZone: string) => void;
  /** Shown after a save attempt; any change of the rule clears it. A preview refused as past shows `past` too. */
  error: RuleError | null;
  /** While the form saves: a surrounding fieldset does not reach these radios, which are not native inputs. */
  disabled: boolean;
};

export function ScheduleRuleField({
  draft,
  onChange,
  timeZone,
  onTimeZoneChange,
  error,
  disabled,
}: ScheduleRuleFieldProps) {
  const t = useTranslations('schedules.rule');
  const tErrors = useTranslations('schedules.errors');
  const format = useFormatter();
  const id = useId();
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;

  // The preview reads only a rule that can be saved; an unsavable one shows «—».
  const checked = checkRule(draft);
  const requestKey =
    'rule' in checked ? JSON.stringify({ rule: checked.rule, timeZone }) : '';
  const readKey = useDebouncedValue(requestKey, PREVIEW_DELAY_MS);
  const preview = useResource(
    async () => {
      if (readKey === '') return null;
      const body = ScheduleNextRunRequestSchema.parse(JSON.parse(readKey));
      try {
        return await schedulesApi.nextRun(body);
      } catch (cause) {
        // A `once` already past is an expected answer while typing, not a failed read.
        if (isPastRefusal(body.rule, cause)) return { past: true as const };
        throw cause;
      }
    },
    readKey,
    'schedules',
    useReadErrors(),
  );
  const past =
    preview.status === 'ready' &&
    preview.data != null &&
    'past' in preview.data;
  // While the next read is on its way the last answer stays, so the line does not blink on every keystroke.
  const readyAt =
    preview.status === 'ready' &&
    preview.data != null &&
    'nextRunAt' in preview.data
      ? preview.data.nextRunAt
      : null;
  const [shownAt, setShownAt] = useState<string | null>(null);
  if (readyAt !== null && readyAt !== shownAt) setShownAt(readyAt);
  const noPreview =
    requestKey === '' || preview.status === 'error' || past || shownAt === null;
  // The preview's refusal of the rule on screen says a `once` has passed before any save.
  const shownError: RuleError | null =
    error ?? (readKey === requestKey && past ? 'past' : null);
  const invalid = (rule: RuleError): boolean => shownError === rule;
  const describedBy = (rule: RuleError): string | undefined =>
    invalid(rule) ? errorId : undefined;

  const set = (next: Partial<RuleDraft>): void =>
    onChange({ ...draft, ...next });
  const toggleDay = (day: number): void => {
    const { days } = draft.weekdays;
    set({
      weekdays: {
        ...draft.weekdays,
        days: days.includes(day)
          ? days.filter((item) => item !== day)
          : [...days, day],
      },
    });
  };

  const timeInput = (value: string, apply: (time: string) => void) => (
    <span className="flex items-center gap-2">
      <span aria-hidden className="text-ui text-muted-foreground">
        {t('at')}
      </span>
      <label htmlFor={`${id}-time`} className="sr-only">
        {t('time')}
      </label>
      <TimeInput
        id={`${id}-time`}
        value={value}
        onChange={apply}
        errorId={invalid('time') ? errorId : undefined}
      />
    </span>
  );

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-ui font-medium text-foreground">
        {t('label')}
      </span>
      <Segments
        aria-labelledby={labelId}
        disabled={disabled}
        items={KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
        value={draft.kind}
        onChange={(kind) => set({ kind })}
        className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap"
      />

      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        {draft.kind === 'once' && (
          <OnceFields
            value={draft.once}
            onChange={(once) => set({ once })}
            error={
              shownError === 'past' || shownError === 'time' ? shownError : null
            }
            errorId={errorId}
          />
        )}
        {draft.kind === 'daily' &&
          timeInput(draft.daily.time, (time) => set({ daily: { time } }))}
        {draft.kind === 'weekdays' && (
          <>
            {/* Seven 40 px days do not fit a 360 px dialog: below `sm` they share the row's width. */}
            <div
              role="group"
              aria-label={t('days')}
              aria-describedby={describedBy('noDays')}
              className="grid w-full grid-cols-7 gap-1 sm:flex sm:w-auto"
            >
              {DAYS.map(([day, key]) => {
                const pressed = draft.weekdays.days.includes(day);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={pressed}
                    aria-label={t(`dayLong.${key}`)}
                    aria-invalid={
                      day === 1 && invalid('noDays') ? true : undefined
                    }
                    onClick={() => toggleDay(day)}
                    className={cn(
                      'h-9 touch:h-10',
                      'w-full rounded-md border text-ui sm:w-10 hover:bg-state-hover',
                      invalid('noDays')
                        ? 'border-destructive'
                        : 'border-border',
                      pressed
                        ? 'bg-secondary font-medium text-foreground'
                        : 'text-muted-foreground',
                    )}
                  >
                    {t(`dayShort.${key}`)}
                  </button>
                );
              })}
            </div>
            {timeInput(draft.weekdays.time, (time) =>
              set({ weekdays: { ...draft.weekdays, time } }),
            )}
          </>
        )}
        {draft.kind === 'every_hours' && (
          <span className="flex flex-col gap-1">
            <label
              htmlFor={`${id}-hours`}
              className={cn(CAPTION, 'text-muted-foreground')}
            >
              {t('hours')}
            </label>
            <Input
              id={`${id}-hours`}
              inputMode="numeric"
              autoComplete="off"
              className="w-20 text-ui"
              value={draft.every_hours.hours}
              aria-invalid={invalid('hours')}
              aria-describedby={describedBy('hours')}
              onChange={(event) =>
                set({ every_hours: { hours: event.target.value.trim() } })
              }
            />
          </span>
        )}
      </div>

      {shownError !== null && (
        <p id={errorId} className={cn(CAPTION, 'text-destructive')}>
          {tErrors(shownError, { max: SCHEDULE_EVERY_HOURS_MAX })}
        </p>
      )}
      <p role="status" className={cn(CAPTION, 'text-foreground')}>
        {noPreview
          ? t('noNext')
          : t('next', { at: formatRunTime(format, shownAt, timeZone) })}
      </p>
      <TimeZoneField
        value={timeZone}
        onChange={onTimeZoneChange}
        disabled={disabled}
      />
    </div>
  );
}

/**
 * A 24-hour `HH:MM` typed as text: a native time field follows the browser's locale (AM/PM), not the interface's. The
 * caller reads what was typed. `errorId` — the error line that names this field; absent while it has none.
 */
/** «{zone} (UTC{offset})»: how a zone reads in the field and its list. */
const zoneLabel = (zone: string): string => `${zone} (UTC${utcOffset(zone)})`;

/**
 * schedule-rule.md, part 5: a searchable list of the IANA zones, each with its offset now. A zone the list does not
 * know (`UTC`, an older name) is added, so the starting value shows and stays until another is chosen (KD-4).
 */
function TimeZoneField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (timeZone: string) => void;
  disabled: boolean;
}) {
  const t = useTranslations('schedules.rule');
  const id = useId();
  const [started] = useState(value);
  const zones = useMemo(() => {
    const known = Intl.supportedValuesOf('timeZone');
    const all = known.includes(started) ? known : [started, ...known];
    return all.map((zone) => ({ value: zone, label: zoneLabel(zone) }));
  }, [started]);
  const chosen = zones.find((zone) => zone.value === value) ?? null;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-ui font-medium text-foreground">
        {t('zoneLabel')}
      </label>
      <Combobox
        items={zones}
        value={chosen}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next.value);
        }}
        isItemEqualToValue={(item, current) => item.value === current.value}
        itemToStringLabel={(zone) => zone.label}
      >
        <ComboboxInput
          id={id}
          render={<Input className="text-ui" />}
          placeholder={t('zoneSearch')}
        />
        <ComboboxDropdown empty={t('zoneNotFound')}>
          {(zone: { value: string; label: string }) => (
            <ComboboxOption key={zone.value} value={zone}>
              <span className="min-w-0 flex-1 truncate">{zone.label}</span>
            </ComboboxOption>
          )}
        </ComboboxDropdown>
      </Combobox>
    </div>
  );
}
