import type { ReactNode } from 'react';
import {
  createFormatter,
  createTranslator,
  IntlProvider,
  type Messages,
  type NamespaceKeys,
  type NestedKeyOf,
} from 'use-intl';

import type { Language } from '@overture-os/contracts';

import { formats } from '../lib/formats';

/** Component tests render in English, the product's default interface language; Russian is checked where a test asks for it. */
const TEST_LANGUAGE: Language = 'en';
/** Same zone as `TZ` of the test runs: dates format identically in Node and through the interface language. */
const TEST_TIME_ZONE = 'Europe/Berlin';

/** The interface language of the tests over the catalogues of the package or app they belong to. */
export function createTestIntl(catalogues: Record<Language, Messages>) {
  /** The interface-language provider every rendered component needs, in English unless the test picks a language. */
  function TestIntlProvider({
    children,
    locale = TEST_LANGUAGE,
  }: {
    children: ReactNode;
    locale?: Language;
  }) {
    return (
      <IntlProvider
        locale={locale}
        messages={catalogues[locale]}
        timeZone={TEST_TIME_ZONE}
        formats={formats}
      >
        {children}
      </IntlProvider>
    );
  }

  /** The translate function a pure text function receives as a parameter, over the same English catalogue. */
  function testTranslator<
    Namespace extends NamespaceKeys<Messages, NestedKeyOf<Messages>>,
  >(namespace: Namespace) {
    return createTranslator({
      locale: TEST_LANGUAGE,
      messages: catalogues[TEST_LANGUAGE],
      namespace,
    });
  }

  return { TestIntlProvider, testTranslator };
}

/** The formatter a pure format function receives as a parameter, in the test zone with the shared formats. */
export function testFormatter(locale: Language = TEST_LANGUAGE) {
  return createFormatter({ locale, timeZone: TEST_TIME_ZONE, formats });
}
