import { localDate, pad } from './formats';

/**
 * The terms of the dialog «Send later» (composer-context LT-01, DC-13), in the browser's time zone: the ready ones and a
 * chosen date and time, which must lie after now — a term in the past never goes as a request.
 */

export type PresetKey = 'inHour' | 'tomorrowMorning' | 'mondayMorning';

export type PresetTerm = { key: PresetKey; at: Date };

const MORNING_HOUR = 9;
const HOUR_MS = 60 * 60 * 1000;
const MONDAY = 1;

const morningIn = (now: Date, days: number): Date =>
  new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + days,
    MORNING_HOUR,
  );

/**
 * «In an hour» — now plus an hour; «Tomorrow morning» — tomorrow at 09:00; «Monday morning» — the nearest Monday after
 * today at 09:00, absent when tomorrow is Monday, since «Tomorrow morning» already is it.
 */
export function presetTerms(now: Date): PresetTerm[] {
  const toMonday = (MONDAY - now.getDay() + 7) % 7 || 7;
  const terms: PresetTerm[] = [
    { key: 'inHour', at: new Date(now.getTime() + HOUR_MS) },
    { key: 'tomorrowMorning', at: morningIn(now, 1) },
  ];
  if (toMonday > 1)
    terms.push({ key: 'mondayMorning', at: morningIn(now, toMonday) });
  return terms;
}

/** A chosen date (`YYYY-MM-DD`) and typed time as a term, or why it cannot be one: not a time, or not after now. */
export function customTerm(
  once: { date: string; time: string },
  now: Date,
): { at: Date } | { error: 'time' | 'past' } {
  const time = parseTime(once.time);
  if (time === null) return { error: 'time' };
  const at = new Date(`${once.date}T${time}:00`);
  return at.getTime() <= now.getTime() ? { error: 'past' } : { at };
}

/** A term as `sendAt`: ISO 8601 in the browser's time zone with its offset — «2026-12-03T09:00:00+01:00». */
export function isoWithOffset(at: Date): string {
  const offset = -at.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}${zone}`;
}

/** «9:05», «09:05», «905» or «0905» — the colon is optional, a numeric keypad has none. */
const TYPED_TIME = /^(\d{1,2}):?(\d{2})$/;

/** A typed time as the API's 24-hour `HH:MM`; null when it is not a time of day. */
export function parseTime(typed: string): string | null {
  const match = TYPED_TIME.exec(typed.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? `${pad(hours)}:${pad(minutes)}` : null;
}

/** Minutes `timeZone` is ahead of UTC at `at`. */
function offsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((item) => item.type === type)?.value);
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
  );
  return Math.round(
    (wall - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000,
  );
}

/** «+3», «−5», «+5:30», «+0» after «UTC». */
function offsetLabel(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return rest === 0 ? `${sign}${hours}` : `${sign}${hours}:${pad(rest)}`;
}

/** The offset of `timeZone` now, for «{zone} (UTC{offset})». */
export const utcOffset = (timeZone: string): string =>
  offsetLabel(offsetMinutes(timeZone, new Date()));

export function defaultOnce(now: Date) {
  const once = new Date(now);
  once.setDate(once.getDate() + 1);
  if (
    once.getMinutes() > 0 ||
    once.getSeconds() > 0 ||
    once.getMilliseconds() > 0
  )
    once.setHours(once.getHours() + 1, 0, 0, 0);
  return { date: localDate(once), time: `${pad(once.getHours())}:00` };
}
