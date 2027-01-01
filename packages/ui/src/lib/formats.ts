import type { createFormatter, Formats } from 'use-intl';

import { formatModel, type ModelNames } from '@overture-os/client';
import { MEGABYTE } from '@overture-os/contracts';

import type { FormatsTranslator } from './translators';

/**
 * The shared date and number formats the interface-language provider receives. The
 * month is always a word and the clock 24-hour in both languages;
 * the currency is always the dollar, its sign placed where the language puts it.
 */
export const formats = {
  dateTime: {
    time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
    day: { day: 'numeric', month: 'short' },
    dayOtherYear: { day: 'numeric', month: 'short', year: 'numeric' },
    dayTime: {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    },
    // The API counts spend and quotas by the UTC month, and the server renders this name too (design Risks):
    // in UTC the server and the browser name the same month.
    month: { month: 'long', timeZone: 'UTC' },
  },
  number: {
    /** Spend and remaining: always cents — «64,20 $», “$64.20”. */
    usd: { style: 'currency', currency: 'USD' },
    /** A cost under a cent: two significant digits — «0,0011 $», “$0.0011”. */
    usdSmall: {
      style: 'currency',
      currency: 'USD',
      maximumSignificantDigits: 2,
    },
    /** A whole quota without cents — «100 $»; `formatQuota` picks it. */
    usdQuota: {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    },
    /** A catalogue price per million tokens: every significant digit up to nine decimals — «0,125 $». */
    usdPrice: {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 9,
    },
    /** A judge's quality on the 0–4 scale: one decimal — «3,7». */
    quality: { minimumFractionDigits: 1, maximumFractionDigits: 1 },
  },
} as const satisfies Formats;

/** The formatter `useFormatter()` returns; pure functions receive it as a parameter. */
export type Formatter = ReturnType<typeof createFormatter>;

export type Moment = string | Date;

const toDate = (at: Moment): Date =>
  typeof at === 'string' ? new Date(at) : at;

// Compared in the formatter's own time zone, so «today» is the viewer's today wherever this runs.
const sameDay = (format: Formatter, a: Date, b: Date): boolean =>
  format.dateTime(a, 'dayOtherYear') === format.dateTime(b, 'dayOtherYear');

/** The time in lists and the feed: “14:32” for today, otherwise “Nov 12, 14:32”. */
export function formatListTime(
  format: Formatter,
  at: Moment,
  now: Date = new Date(),
): string {
  const date = toDate(at);
  return format.dateTime(date, sameDay(format, date, now) ? 'time' : 'dayTime');
}

const sameYear = (format: Formatter, a: Date, b: Date): boolean =>
  format.dateTime(a, { year: 'numeric' }) ===
  format.dateTime(b, { year: 'numeric' });

/** The month of a moment: “November”, with the year when it is not this year's. */
export function formatMonthOf(
  format: Formatter,
  at: Moment,
  now: Date = new Date(),
): string {
  const date = toDate(at);
  return format.dateTime(
    date,
    sameYear(format, date, now)
      ? { month: 'long' }
      : { month: 'long', year: 'numeric' },
  );
}

/** A calendar day without time, `YYYY-MM-DD` (the last day of a task's runs). */
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day of a moment: “Nov 12”, with the year when it is not this year's. A calendar day `YYYY-MM-DD` reads as
 * midnight UTC and prints in UTC, so it shows the day it names in every time zone.
 */
export function formatDay(format: Formatter, at: Moment): string {
  const now = new Date();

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

const KILOBYTE = 1024;

/**
 * A file's size in the megabytes the administrator sets the limit in: bytes
 * and kilobytes whole, megabytes with one decimal — “512 B”, “48 KB”, “8.4 MB”.
 */
export function formatFileSize(t: FormatsTranslator, bytes: number): string {
  if (bytes < KILOBYTE) return t('fileSize.bytes', { size: bytes });
  if (bytes < MEGABYTE) {
    return t('fileSize.kilobytes', { size: Math.round(bytes / KILOBYTE) });
  }

  return t('fileSize.megabytes', { size: bytes / MEGABYTE });
}

/** A duration in steps: "<1 s", "42 s", "3 min 5 s", "2 h 14 min". */
export function formatDuration(t: FormatsTranslator, ms: number): string {
  if (ms < 1000) return t('duration.underSecond');

  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return t('duration.seconds', { seconds });

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest === 0
      ? t('duration.minutes', { minutes })
      : t('duration.minutesSeconds', { minutes, seconds: rest });
  }

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? t('duration.hours', { hours })
    : t('duration.hoursMinutes', { hours, minutes: rest });
}

/** A number as two digits: `5` → `05`. */
export const pad = (value: number): string => String(value).padStart(2, '0');

/** The browser's calendar day of a moment as `YYYY-MM-DD`, the form of the API's days. */
export const localDate = (at: Date): string =>
  `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** The model a record runs on: `null` is the default chat model, named when `names` knows it. */
export function formatRecordModel(
  t: FormatsTranslator,
  modelId: string | null,
  names?: ModelNames,
): string {
  if (modelId !== null) return formatModel(modelId, names);

  const defaultModel = names?.defaultModel;
  if (defaultModel === undefined) return t('defaultModel');
  if (defaultModel === null) return t('defaultModelUnset');

  return t('defaultModelNamed', { model: formatModel(defaultModel, names) });
}

/** A coming moment by its day: “today at 18:00”, “tomorrow at 09:00”, otherwise “Dec 3, 09:00”. */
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

const MINUTE_MS = 60_000;

/** A past moment by how long ago it was: “just now”, “5 minutes ago”, “2 hours ago”, “yesterday”, then its day and time. */
export function formatTimeAgo(
  format: Formatter,
  t: FormatsTranslator,
  at: Moment,
  now: Date = new Date(),
): string {
  const date = toDate(at);
  const minutes = Math.floor((now.getTime() - date.getTime()) / MINUTE_MS);
  if (minutes < 1) return t('ago.now');
  if (minutes < 60) return t('ago.minutes', { count: minutes });
  if (sameDay(format, date, now)) {
    return t('ago.hours', { count: Math.floor(minutes / 60) });
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return sameDay(format, date, yesterday)
    ? t('ago.yesterday')
    : format.dateTime(date, 'dayTime');
}

/** A running time in whole minutes, so its text changes once a minute: "<1 min", "3 min", "2 h 14 min". */
export function formatRunMinutes(
  t: FormatsTranslator,
  seconds: number,
): string {
  const minutes = Math.floor(seconds / 60);
  return minutes === 0
    ? t('duration.underMinute')
    : formatDuration(t, minutes * MINUTE_MS);
}
