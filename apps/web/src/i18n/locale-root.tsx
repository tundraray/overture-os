import { cookies } from 'next/headers';
import type { ReactNode } from 'react';

import { LOCALE_COOKIE } from '@overture-os/contracts';

import { catalogOf } from './catalog';
import { IntlProvider } from './intl-provider';
import { pickLocale } from './pick-locale';

/**
 * Picks the interface language of the request and hands it to the client provider (design-web.md, KD-2).
 * Reads request data, so it sits inside the root layout's <Suspense>. Imports nothing from next-intl.
 */
export async function LocaleRoot({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const { locale, source } = pickLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  return (
    <>
      {/* `locale` is from the closed set `en` | `ru`, never request text: the static `lang="en"` is fixed before paint. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `document.documentElement.lang=${JSON.stringify(locale)};`,
        }}
      />
      <IntlProvider
        locale={locale}
        source={source}
        messages={catalogOf(locale)}
      >
        {children}
      </IntlProvider>
    </>
  );
}
