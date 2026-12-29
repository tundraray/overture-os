import { createTestIntl } from '@overture-os/ui/testing';
import { catalogOf } from '@/i18n/catalog';

/** The interface language of the Web tests, over the whole catalogue of the app. */
export const { TestIntlProvider, testTranslator } = createTestIntl({
  en: catalogOf('en'),
  ru: catalogOf('ru'),
});
