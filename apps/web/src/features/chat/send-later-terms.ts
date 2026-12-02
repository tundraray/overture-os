import { parseTime } from '@/features/schedules/schedule-rule-field';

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

const pad = (value: number): string => String(value).padStart(2, '0');

/** A term as `sendAt`: ISO 8601 in the browser's time zone with its offset — «2026-12-03T09:00:00+01:00». */
export function isoWithOffset(at: Date): string {
  const offset = -at.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}${zone}`;
}
