'use client';

import { DialogCloseLabel } from '@overture-os/ui';
import { useEffect, type ReactNode } from 'react';
import { NextIntlClientProvider, type IntlError } from 'next-intl';
import { formats } from './formats';
import type { Messages } from './catalog';
import type { Locale, LocaleSource } from './pick-locale';
import { logger } from '@/lib/logger';

type IntlProviderProps = {
  locale: Locale;
  /** Where the language came from, for the log. */
  source: LocaleSource;
  messages: Messages;
  children: ReactNode;
};

const onError = (error: IntlError): void => {
  logger.error('i18n: message failed', {
    code: error.code,
    message: error.message,
  });
};

// The key name is never shown to the user (NFR-02); the failure is already logged by onError.
const getMessageFallback = (): string => '';

/**
 * The only module that renders `NextIntlClientProvider`: imported from a server component, the
 * package resolves to its server provider, which needs the plugin (design-web.md, KD-1; ADR-0020).
 */
export function IntlProvider({
  locale,
  source,
  messages,
  children,
}: IntlProviderProps) {
  // Keeps `lang` on <html> in step after a language change; the inline script covers the first paint. The log runs
  // here, in the browser: the server's prerender refuses the current time that `after` and the logger read.
  useEffect(() => {
    document.documentElement.lang = locale;
    logger.debug('i18n: locale picked', { locale, source });
  }, [locale, source]);

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      formats={formats}
      onError={onError}
      getMessageFallback={getMessageFallback}
    >
      <DialogCloseLabel value={messages.common.close}>
        {children}
      </DialogCloseLabel>
    </NextIntlClientProvider>
  );
}
