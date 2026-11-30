import { describe, expect, it } from 'vitest';
import { pickLocale, type LocalePick } from './pick-locale';

// The employee's choice wins; anything else is English, never request text.
describe('picks the interface language from the cookie, else English', () => {
  it.each<[string, string | undefined, LocalePick]>([
    ['the chosen language', 'ru', { locale: 'ru', source: 'cookie' }],
    ['English for a junk cookie', 'de', { locale: 'en', source: 'default' }],
    [
      'English without a choice',
      undefined,
      { locale: 'en', source: 'default' },
    ],
  ])('picks %s', (_, cookie, expected) => {
    expect(pickLocale(cookie)).toEqual(expected);
  });
});
