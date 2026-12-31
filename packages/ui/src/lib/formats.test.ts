import { createFormatter } from 'use-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Language as Locale } from '@overture-os/contracts';

import { testFormatter } from '../testing/intl';

import { formatDay, formatMonth, formats, type Formatter } from './formats';

// Moments in the test zone (Europe/Berlin, UTC+1 in November).
const NOW = new Date('2026-11-21T15:00:00Z');

const westOfUtc = createFormatter({
  locale: 'en',
  timeZone: 'America/New_York',
  formats,
});

// A due date reads as the day it names in every time zone.
describe('formats moments by the interface language', () => {
  beforeEach(() => {
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Locale, (format: Formatter) => string, string]>([
    // a due date is the calendar day it names; west of UTC its midnight UTC is still the previous evening.
    [
      'due day west of UTC',
      'en',
      () => formatDay(westOfUtc, '2026-12-10'),
      'Dec 10',
    ],
  ])('%s in %s', (_case, locale, render, expected) => {
    expect(render(testFormatter(locale))).toBe(expected);
  });
});

// Intl separates Russian digit groups and the currency sign with U+00A0.
const NBSP = String.fromCharCode(0xa0);

// 1, foundations «Даты, числа и деньги»: the dollar sign stands where the language puts it,
// Russian amounts take a comma, and the month is named in UTC, the zone the API counts it in.
describe('formats numbers, money and the month by the interface language', () => {
  it.each<[string, Locale, (format: Formatter) => string, string]>([
    ['money', 'ru', (f) => f.number(64.2, 'usd'), `64,20${NBSP}$`],
    [
      'price with every significant digit',
      'ru',
      (f) => f.number(0.000000001, 'usdPrice'),
      `0,000000001${NBSP}$`,
    ],
    // West of UTC the first of the month is still the previous month's evening: the name must not follow it.
    [
      'month west of UTC',
      'en',
      () =>
        formatMonth(
          createFormatter({
            locale: 'en',
            timeZone: 'America/New_York',
            formats,
          }),
          '2026-11',
        ),
      'November',
    ],
  ])('%s in %s', (_case, locale, render, expected) => {
    expect(render(testFormatter(locale))).toBe(expected);
  });
});
