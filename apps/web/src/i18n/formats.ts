import {
  type Formatter,
  type Moment,
  formatDuration,
  toDate,
  sameDay,
} from '@overture-os/ui';
import type { FormatsTranslator } from './catalog';

export {
  type Formatter,
  formats,
  formatListTime,
  formatDuration,
} from '@overture-os/ui';

const sameYear = (format: Formatter, a: Date, b: Date): boolean =>
  format.dateTime(a, { year: 'numeric' }) ===
  format.dateTime(b, { year: 'numeric' });

/** A number as two digits: `5` → `05`. */
export const pad = (value: number): string => String(value).padStart(2, '0');

/** The browser's calendar day of a moment as `YYYY-MM-DD`, the form of the API's days. */
export const localDate = (at: Date): string =>
  `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** A calendar day without time, `YYYY-MM-DD` (a task's due date). */
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day of a moment: “Nov 12”, with the year when it is not this year's. A calendar day `YYYY-MM-DD` reads as
 * midnight UTC and prints in UTC, so it shows the day it names in every time zone (tracker-extras KD-5).
 */
export function formatDay(
  format: Formatter,
  at: Moment,
  now: Date = new Date(),
): string {
  if (typeof at === 'string' && DAY_ONLY.test(at)) {
    const day = new Date(`${at}T00:00:00Z`);
    const thisYear =
      format.dateTime(day, { year: 'numeric', timeZone: 'UTC' }) ===
      format.dateTime(now, { year: 'numeric' });
    return format.dateTime(day, thisYear ? 'day' : 'dayOtherYear', {
      timeZone: 'UTC',
    });
  }
  const date = toDate(at);
  return format.dateTime(
    date,
    sameYear(format, date, now) ? 'day' : 'dayOtherYear',
  );
}

/** A coming moment by its day: “today, 18:00”, “tomorrow, 09:00”, otherwise “Dec 3, 09:00” (message-queue.md). */
export function formatComingTime(
  format: Formatter,
  t: FormatsTranslator,
  at: Moment,
  now: Date = new Date(),
): string {
  const date = toDate(at);
  const time = format.dateTime(date, 'time');
  if (sameDay(format, date, now)) return t('todayAt', { time });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(format, date, tomorrow)) return t('tomorrowAt', { time });
  return format.dateTime(date, 'dayTime');
}

/**
 * A quota: a whole amount without cents — «100 $», “$100”; any other with cents, as spend reads beside it —
 * «1 250,50 $», “$1,250.50”. Intl has no “0 or 2 decimals”, so the amount in cents decides.
 */
export function formatQuota(format: Formatter, usd: number): string {
  return format.number(
    usd,
    Math.round(usd * 100) % 100 === 0 ? 'usdQuota' : 'usd',
  );
}

/** The UTC month `YYYY-MM` of a moment: the month the API counts spend and quotas in. */
export function utcMonthOf(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** `2026-11` → “November”, for a “… for {month}” phrase. */
export function formatMonth(format: Formatter, month: string): string {
  return format.dateTime(new Date(`${month}-01T00:00:00Z`), 'month');
}

/** A running time in whole minutes, so its text changes once a minute: "<1 min", "3 min", "2 h 14 min". */
export function formatRunMinutes(
  t: FormatsTranslator,
  seconds: number,
): string {
  const minutes = Math.floor(seconds / 60);
  return minutes === 0
    ? t('duration.underMinute')
    : formatDuration(t, minutes * 60_000);
}
