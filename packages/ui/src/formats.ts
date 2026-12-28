import { formatModel, type ModelNames } from '@overture-os/client';
import { MEGABYTE } from '@overture-os/contracts';
import type { createFormatter, Formats, useTranslations } from 'use-intl';

/**
 * The shared date and number formats the interface-language provider receives (design-web.md;
 * design-system foundations.md). The month is always a word and the clock 24-hour in both languages;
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

export const toDate = (at: Moment): Date =>
  typeof at === 'string' ? new Date(at) : at;

// Compared in the formatter's own time zone, so «today» is the viewer's today wherever this runs.
export const sameDay = (format: Formatter, a: Date, b: Date): boolean =>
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

const KILOBYTE = 1024;

/**
 * A file's size in the megabytes the administrator sets the limit in (conversation-file.md, Content Rules): bytes
 * and kilobytes whole, megabytes with one decimal — “512 B”, “48 KB”, “8.4 MB”.
 */
export function formatFileSize(
  t: ReturnType<typeof useTranslations<'formats'>>,
  bytes: number,
): string {
  if (bytes < KILOBYTE) return t('fileSize.bytes', { size: bytes });
  if (bytes < MEGABYTE)
    return t('fileSize.kilobytes', { size: Math.round(bytes / KILOBYTE) });
  return t('fileSize.megabytes', { size: bytes / MEGABYTE });
}

/** A duration by the foundations steps: "<1 s", "42 s", "3 min 5 s", "2 h 14 min". */
export function formatDuration(
  t: ReturnType<typeof useTranslations<'formats'>>,
  ms: number,
): string {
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
  t: ReturnType<typeof useTranslations<'formats'>>,
  modelId: string | null,
  names?: ModelNames,
): string {
  if (modelId !== null) return formatModel(modelId, names);
  const defaultModel = names?.defaultModel;
  if (defaultModel === undefined) return t('defaultModel');
  if (defaultModel === null) return t('defaultModelUnset');
  return t('defaultModelNamed', { model: formatModel(defaultModel, names) });
}

/** A coming moment by its day: “today, 18:00”, “tomorrow, 09:00”, otherwise “Dec 3, 09:00” (message-queue.md). */
export function formatComingTime(
  format: Formatter,
  t: ReturnType<typeof useTranslations<'formats'>>,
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

export function formatRunMinutes(
  t: ReturnType<typeof useTranslations<'formats'>>,
  seconds: number,
): string {
  const minutes = Math.floor(seconds / 60);
  return minutes === 0
    ? t('duration.underMinute')
    : formatDuration(t, minutes * 60_000);
}
