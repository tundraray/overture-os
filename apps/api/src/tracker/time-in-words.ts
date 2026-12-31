import { HttpException } from '@nestjs/common';

import { refused, type ToolRefusal } from '@overture-os/agents';
import {
  ApiErrorSchema,
  TrackerTimeInvalidReasonSchema,
  type TrackerTimeInvalidReason,
  type TrackerWhen,
} from '@overture-os/contracts';

import { errorCodeOf } from '../common/api-error';

/** How the tools of the chat and of the assistant read and tell the time of a task or an activity. */

/** The forms of a rule and what its time is counted in, for the description of a tool. */
export const RULE_FORMS =
  'rule is in local time: {kind:"once",date:"YYYY-MM-DD",time:"HH:MM"}, {kind:"daily",time}, {kind:"weekdays",days:[1..7, 1 is Monday],time}, {kind:"every_hours",hours}. Leave timeZone out unless the user names one: a new time takes the zone of the user, a saved one keeps its zone.';

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** `YYYY-MM-DD HH:MM, <weekday>` of an instant in a time zone. */
export function localTime(instant: Date, timeZone: string): string {
  const local = Temporal.Instant.fromEpochMilliseconds(
    instant.getTime(),
  ).toZonedDateTimeISO(timeZone);

  const time = local.toPlainTime().toString({ smallestUnit: 'minute' });
  return `${local.toPlainDate().toString()} ${time}, ${WEEKDAYS[local.dayOfWeek - 1]}`;
}

/** The rule with its zone and end, and the next run. */
export function timeLines(
  { rule, timeZone, endDate }: TrackerWhen,
  { paused, nextRunAt }: { paused: boolean; nextRunAt: Date | null },
): readonly [string, string] {
  const end = endDate === null ? '' : `, until ${endDate}`;

  const next =
    nextRunAt === null
      ? `none${paused ? ', paused' : ''}`
      : localTime(nextRunAt, timeZone);

  return [
    `rule: ${JSON.stringify(rule)} in ${timeZone}${end}`,
    `next run: ${next}`,
  ];
}

/** The parts of a time a call names. */
export type NamedTime = {
  [Part in keyof TrackerWhen]?: TrackerWhen[Part] | undefined;
};

/**
 * The saved time with the named parts over it, a new one in `newZone` when it names none: `undefined` — the call names
 * no part, `null` — it does, and there is no rule.
 */
export function whenWith(
  saved: TrackerWhen | null,
  { rule, timeZone, endDate }: NamedTime,
  newZone: string,
): TrackerWhen | null | undefined {
  if (rule === undefined && timeZone === undefined && endDate === undefined) {
    return undefined;
  }

  const full = rule ?? saved?.rule;
  if (full === undefined) return null;

  return {
    rule: full,
    timeZone: timeZone ?? saved?.timeZone ?? newZone,
    endDate: endDate === undefined ? (saved?.endDate ?? null) : endDate,
  };
}

export const NO_RULE = refused('rule: there is no time to change, name a rule');

const TIME_REFUSALS: Record<TrackerTimeInvalidReason, string> = {
  unknown_time_zone: 'timeZone: there is no IANA time zone with this name',
  no_such_date: 'rule or endDate: the calendar has no such date',
  past: 'rule or endDate: no run is ahead, this time has passed',
};

/** The refusal of a time that cannot be saved; `undefined` — the error is another one. */
export function timeRefusalOf(error: unknown): ToolRefusal | undefined {
  if (
    !(error instanceof HttpException) ||
    errorCodeOf(error) !== 'TRACKER_TIME_INVALID'
  ) {
    return undefined;
  }

  const { reason } = ApiErrorSchema.parse(error.getResponse());
  return refused(TIME_REFUSALS[TrackerTimeInvalidReasonSchema.parse(reason)]);
}
