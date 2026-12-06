import type { Language } from '@overture-os/contracts';
import { type ApiTexts, en } from './en';
import { ru } from './ru';

/** Every text the API writes in the user's language. */
export const TEXTS: Record<Language, ApiTexts> = { en, ru };
