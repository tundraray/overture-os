import { describe, expect, it } from 'vitest';

import {
  customTerm,
  isoWithOffset,
  parseTime,
  presetTerms,
} from './send-later-terms';

/** The presets as the dialog sends them: key and `sendAt`. */
const presets = (now: Date): [string, string][] =>
  presetTerms(now).map(({ key, at }) => [key, isoWithOffset(at)]);

/** A chosen date and time as `sendAt`, or the field error the dialog shows instead of a request. */
const custom = (date: string, time: string, now: Date): string => {
  const term = customTerm({ date, time }, now);
  return 'at' in term ? isoWithOffset(term.at) : `error:${term.error}`;
};

// Moments in the test zone (TZ=Europe/Berlin). 2026-12-02 is a Wednesday.
const WEDNESDAY = new Date('2026-12-02T14:40:00+01:00');
const SUNDAY = new Date('2026-12-06T20:15:00+01:00');
const BEFORE_DST = new Date('2026-03-29T01:30:00+01:00');

// composer-context LT-01, DC-13: ready terms in the browser's zone; a past or present time never becomes a request.
describe('terms of «Send later»', () => {
  it.each<[string, () => unknown, unknown]>([
    [
      'presets on a Wednesday',
      () => presets(WEDNESDAY),
      [
        ['inHour', '2026-12-02T15:40:00+01:00'],
        ['tomorrowMorning', '2026-12-03T09:00:00+01:00'],
        ['mondayMorning', '2026-12-07T09:00:00+01:00'],
      ],
    ],
    [
      'no «Monday morning» when tomorrow is Monday',
      () => presets(SUNDAY),
      [
        ['inHour', '2026-12-06T21:15:00+01:00'],
        ['tomorrowMorning', '2026-12-07T09:00:00+01:00'],
      ],
    ],
    [
      '«In an hour» across the summer time change',
      () => presets(BEFORE_DST)[0],
      ['inHour', '2026-03-29T03:30:00+02:00'],
    ],
    [
      'own time in the past',
      () => custom('2026-12-02', '14:00', WEDNESDAY),
      'error:past',
    ],
    [
      'own time exactly now',
      () => custom('2026-12-02', '14:40', WEDNESDAY),
      'error:past',
    ],
    [
      'own time not a time',
      () => custom('2026-12-02', '25:00', WEDNESDAY),
      'error:time',
    ],
    [
      'own time a minute ahead',
      () => custom('2026-12-02', '14:41', WEDNESDAY),
      '2026-12-02T14:41:00+01:00',
    ],
  ])('%s', (_, term, expected) => {
    expect(term()).toEqual(expected);
  });
});

// The time is typed as text in every browser locale; the API takes only a 24-hour `HH:MM`.
describe('parseTime', () => {
  it.each([
    ['09:00', '09:00'],
    ['9:05', '09:05'],
    ['0905', '09:05'],
    ['905', '09:05'],
    [' 23:59 ', '23:59'],
    ['00:00', '00:00'],
    ['24:00', null],
    ['12:60', null],
    ['9', null],
    ['09:00 AM', null],
    ['', null],
  ])('reads %j as %j', (typed, expected) => {
    expect(parseTime(typed)).toBe(expected);
  });
});
