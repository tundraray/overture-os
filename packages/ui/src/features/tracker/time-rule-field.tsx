'use client';

import { useId, useMemo, useState } from 'react';
import { createFormatter, useLocale, useTranslations } from 'use-intl';

import { isApiRequestError, trackerApi } from '@overture-os/client';
import {
  TRACKER_EVERY_HOURS_MAX,
  TrackerErrorCodeSchema,
  TrackerTimeInvalidReasonSchema,
  TrackerWhenSchema,
  type TrackerRule,
  type TrackerWhen,
} from '@overture-os/contracts';

import { AdminSelectField } from '../../admin-form';
import {
  Combobox,
  ComboboxDropdown,
  ComboboxInput,
  ComboboxOption,
} from '../../combobox';
import { CAPTION } from '../../documents/form-parts';
import { FieldError } from '../../field';
import { formatComingTime, formats, localDate } from '../../formats';
import { Input } from '../../input';
import { OnceFields, TimeInput } from '../../once-fields';
import { defaultOnce, parseTime, utcOffset } from '../../send-later-terms';
import { useDebouncedValue } from '../../use-debounced-value';
import { useResource } from '../../use-resource';
import { cn } from '../../utils';

import { DAYS } from './rule-text';

type RuleKind = TrackerRule['kind'];

/** `now` — the task runs once at its creation; `none` — a saved task that has no time. */
export type TimeKind = 'now' | 'none' | RuleKind;

export const RULE_KINDS: readonly RuleKind[] = [
  'once',
  'daily',
  'weekdays',
  'every_hours',
];

/** The preview asks the server once typing has paused. */
const PREVIEW_DELAY_MS = 400;

/**
 * The values of every kind, so switching kinds keeps what was typed. Times are `HH:MM`, dates `YYYY-MM-DD`, the
 * hours as typed.
 */
export type TimeDraft = {
  kind: TimeKind;
  once: { date: string; time: string };
  daily: { time: string };
  weekdays: { days: readonly number[]; time: string };
  every_hours: { hours: string };
  /** The last day of a repeating rule; it counts only while `ends`. */
  ends: boolean;
  endDate: string;
  timeZone: string;
};

/** Why the time cannot be saved; the catalogue key of its error text. */
export type TimeError =
  | 'past'
  | 'noDays'
  | 'hours'
  | 'time'
  | 'noSuchDate'
  | 'noRuns'
  | 'unknownZone';

export const hasTime = (kind: TimeKind): kind is RuleKind =>
  kind !== 'now' && kind !== 'none';

export const isRepeating = (kind: TimeKind): boolean =>
  hasTime(kind) && kind !== 'once';

/** A new task's time: "Now", the other kinds at their defaults, the last day a month ahead, the browser's zone. */
export function defaultTimeDraft(now: Date): TimeDraft {
  return {
    kind: 'now',
    once: defaultOnce(now),
    daily: { time: '09:00' },
    weekdays: { days: [1, 2, 3, 4, 5], time: '09:00' },
    every_hours: { hours: '1' },
    ends: false,
    endDate: localDate(
      new Date(now.getFullYear(), now.getMonth() + 1, now.getDate()),
    ),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** A saved time in its kind's place, the other kinds at their defaults. */
export function timeDraftOf(when: TrackerWhen | null, now: Date): TimeDraft {
  const defaults = defaultTimeDraft(now);
  if (when === null) return { ...defaults, kind: 'none' };

  const { rule, timeZone, endDate } = when;

  const draft = {
    ...defaults,
    kind: rule.kind,
    ends: endDate !== null,
    endDate: endDate ?? defaults.endDate,
    timeZone,
  };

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

function checkRule(
  kind: RuleKind,
  draft: TimeDraft,
): { rule: TrackerRule } | { error: TimeError } {
  if (kind === 'every_hours') {
    const { hours } = draft.every_hours;
    return /^\d+$/.test(hours) &&
      Number(hours) >= 1 &&
      Number(hours) <= TRACKER_EVERY_HOURS_MAX
      ? { rule: { kind, hours: Number(hours) } }
      : { error: 'hours' };
  }

  const time = parseTime(draft[kind].time);
  if (kind === 'weekdays' && draft.weekdays.days.length === 0) {
    return { error: 'noDays' };
  }
  if (time === null) return { error: 'time' };

  switch (kind) {
    case 'once':
      return { rule: { kind, date: draft.once.date, time } };
    case 'daily':
      return { rule: { kind, time } };
    case 'weekdays': {
      const days = [...draft.weekdays.days].sort((a, b) => a - b);
      return { rule: { kind, days, time } };
    }
  }
}

/** The time the draft makes, `null` without one, or why it cannot be saved; whether it has a run ahead the server says. */
export function checkTime(
  draft: TimeDraft,
): { when: TrackerWhen | null } | { error: TimeError } {
  const { kind, timeZone } = draft;
  if (!hasTime(kind)) return { when: null };

  const checked = checkRule(kind, draft);
  if ('error' in checked) return checked;

  const endDate = isRepeating(kind) && draft.ends ? draft.endDate : null;
  return { when: { rule: checked.rule, timeZone, endDate } };
}

/** Why the server refused a time of this kind; `null` — it refused something else. */
export function timeRefusal(cause: unknown, kind: TimeKind): TimeError | null {
  if (
    !isApiRequestError(cause) ||
    cause.code !== TrackerErrorCodeSchema.enum.TRACKER_TIME_INVALID
  ) {
    return null;
  }

  switch (TrackerTimeInvalidReasonSchema.parse(cause.reason)) {
    case 'past':
      return isRepeating(kind) ? 'noRuns' : 'past';
    case 'no_such_date':
      return 'noSuchDate';
    case 'unknown_time_zone':
      return 'unknownZone';
  }
}

export type TimeRuleFieldProps = {
  draft: TimeDraft;
  onChange: (draft: TimeDraft) => void;
  /** The kinds the form offers, in the order of the list. */
  kinds: readonly TimeKind[];
  /**
   * The time on screen is the saved one: its own next run is shown, and with no run ahead that is not an error.
   * `null` — a new or changed time.
   */
  saved: { nextRunAt: string | null } | null;
  /** Shown after a save attempt; a preview the server refused shows its reason too. */
  error: TimeError | null;
  disabled: boolean;
};

/** "When" of the task form: the kind of time, its parameters, the next run from the server and the last day. */
export function TimeRuleField({
  draft,
  onChange,
  kinds,
  saved,
  error,
  disabled,
}: TimeRuleFieldProps) {
  const t = useTranslations('tracker.rule');
  const tErrors = useTranslations('tracker.timeErrors');
  const tFormats = useTranslations('formats');
  const locale = useLocale();
  const id = useId();
  const errorId = `${id}-error`;
  const endErrorId = `${id}-end-error`;
  const { kind, timeZone } = draft;

  // The preview reads only a time that can be saved; an unsavable one shows «—».
  const checked = checkTime(draft);
  const savedRunAt = saved?.nextRunAt ?? null;

  const requestKey =
    'when' in checked && checked.when !== null && savedRunAt === null
      ? JSON.stringify(checked.when)
      : '';

  const readKey = useDebouncedValue(requestKey, PREVIEW_DELAY_MS);

  const preview = useResource(
    async () => {
      if (readKey === '') return null;

      const when = TrackerWhenSchema.parse(JSON.parse(readKey));

      try {
        return await trackerApi.nextRun(when);
      } catch (cause) {
        // A time without a run ahead is an expected answer while typing, not a failed read.
        const refused = timeRefusal(cause, when.rule.kind);
        if (refused !== null) return { refused };

        throw cause;
      }
    },
    readKey,
    'tracker',
  );

  const refused =
    preview.data != null && 'refused' in preview.data
      ? preview.data.refused
      : null;

  // While the next read is on its way the last answer stays, so the line does not blink on every keystroke.
  const readyAt =
    preview.data != null && 'nextRunAt' in preview.data
      ? preview.data.nextRunAt
      : null;

  const [shownAt, setShownAt] = useState<string | null>(null);
  if (readyAt !== null && readyAt !== shownAt) setShownAt(readyAt);

  const nextRunAt =
    savedRunAt ??
    (requestKey === '' || preview.status === 'error' || refused !== null
      ? null
      : shownAt);

  // The preview's refusal of the time on screen is shown before any save.
  const shownError: TimeError | null =
    error ?? (saved === null && readKey === requestKey ? refused : null);

  const endError =
    isRepeating(kind) &&
    (shownError === 'noRuns' || shownError === 'noSuchDate')
      ? shownError
      : null;

  const ruleError =
    endError !== null || shownError === 'unknownZone' ? null : shownError;

  const invalid = (rule: TimeError): boolean => ruleError === rule;

  const describedBy = (rule: TimeError): string | undefined =>
    invalid(rule) ? errorId : undefined;

  const set = (next: Partial<TimeDraft>): void =>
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
      <AdminSelectField
        id={`${id}-kind`}
        label={t('label')}
        value={kind}
        options={kinds.map((value) => ({ value, label: t(`kind.${value}`) }))}
        onChange={(value) => {
          const chosen = kinds.find((item) => item === value);
          if (chosen !== undefined) set({ kind: chosen });
        }}
        error={undefined}
        disabled={disabled}
      />
      {hasTime(kind) && (
        <>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            {kind === 'once' && (
              <OnceFields
                value={draft.once}
                onChange={(once) => set({ once })}
                error={
                  invalid('noSuchDate') || invalid('past')
                    ? 'past'
                    : invalid('time')
                      ? 'time'
                      : null
                }
                errorId={errorId}
              />
            )}
            {kind === 'daily' &&
              timeInput(draft.daily.time, (time) => set({ daily: { time } }))}
            {kind === 'weekdays' && (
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
            {kind === 'every_hours' && (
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

          {ruleError !== null && (
            <p id={errorId} className={cn(CAPTION, 'text-destructive')}>
              {tErrors(ruleError, { max: TRACKER_EVERY_HOURS_MAX })}
            </p>
          )}
          <p role="status" className={cn(CAPTION, 'text-foreground')}>
            {nextRunAt === null
              ? t('noNext')
              : t('next', {
                  at: formatComingTime(
                    createFormatter({ locale, timeZone, formats }),
                    tFormats,
                    nextRunAt,
                  ),
                })}
          </p>
        </>
      )}
      {isRepeating(kind) && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-end gap-2">
            <AdminSelectField
              id={`${id}-end`}
              label={t('end.label')}
              value={draft.ends ? 'date' : 'never'}
              options={(['never', 'date'] as const).map((value) => ({
                value,
                label: t(`end.${value}`),
              }))}
              onChange={(value) => set({ ends: value === 'date' })}
              error={undefined}
              disabled={disabled}
            />
            {draft.ends && (
              <Input
                type="date"
                aria-label={t('date')}
                className="w-40 shrink-0 text-ui"
                value={draft.endDate}
                aria-invalid={endError !== null}
                aria-describedby={endError === null ? undefined : endErrorId}
                onChange={(event) => {
                  const endDate = event.target.value;
                  if (endDate !== '') set({ endDate });
                }}
              />
            )}
          </div>
          <FieldError id={endErrorId} className={CAPTION}>
            {endError !== null && tErrors(endError)}
          </FieldError>
        </div>
      )}
    </div>
  );
}

/** «{zone} (UTC{offset})»: how a zone reads. */
const zoneLabel = (zone: string): string => `${zone} (UTC${utcOffset(zone)})`;

/** The label of a zone that is not the browser's own; `false` for the browser's. */
export const otherZoneLabel = (zone: string): string | false =>
  zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && zoneLabel(zone);

/**
 * A searchable list of the IANA zones, each with its offset now. A zone the list does not know (`UTC`, an older name)
 * is added, so the starting value shows and stays until another is chosen.
 */
export function TimeZoneField({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string;
  onChange: (timeZone: string) => void;
  error: string | undefined;
  disabled: boolean;
}) {
  const t = useTranslations('tracker.rule');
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
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${id}-error`}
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
      <FieldError id={`${id}-error`} className={CAPTION}>
        {error}
      </FieldError>
    </div>
  );
}
