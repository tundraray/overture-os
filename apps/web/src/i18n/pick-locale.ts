import { LanguageSchema, type Language } from '@overture-os/contracts';

/** An interface language: the contract's closed set (design-web.md, KD-4). */
export type Locale = Language;

export type LocaleSource = 'cookie' | 'default';
export type LocalePick = { locale: Locale; source: LocaleSource };

const isLocale = (value: string | undefined): value is Locale =>
  LanguageSchema.options.some((locale) => locale === value);

/**
 * The interface language of a document request: the employee's choice copied into the cookie, else
 * English. The browser's language is not consulted; anything outside the closed set is ignored.
 */
export function pickLocale(cookieValue: string | undefined): LocalePick {
  if (isLocale(cookieValue)) return { locale: cookieValue, source: 'cookie' };
  return { locale: 'en', source: 'default' };
}
