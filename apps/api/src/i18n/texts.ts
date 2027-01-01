import type { Language } from '@overture-os/contracts';

import { en, type ApiTexts } from './en';
import { ru } from './ru';

/** Every text the API writes in the user's language. */
export const TEXTS: Record<Language, ApiTexts> = { en, ru };

/** What the assistant is called while its user gave it no name. */
export const ASSISTANT_NAMES: Record<Language, string> = {
  en: en.assistant,
  ru: ru.assistant,
};
