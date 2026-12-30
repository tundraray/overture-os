import { uiMessages } from '@overture-os/ui';

import type { Locale } from './pick-locale';
import enLogin from './translations/en/login.json';
import enPages from './translations/en/pages.json';
import ruLogin from './translations/ru/login.json';
import ruPages from './translations/ru/pages.json';

/**
 * Every text of every language, for the server only: a browser module takes only types from here, since `LocaleRoot`
 * sends the page the catalogue of its language. One entry per screen area; an area is a next-intl namespace. Each
 * language has its folder in `./translations`, with one file per area under the same name: `en/<area>.json` and
 * `ru/<area>.json`. A new area is registered here.
 */
const en = {
  ...uiMessages.en,
  login: enLogin,
  pages: enPages,
};

/** The English catalog sets the type, so `tsc` rejects a Russian catalog missing a key. */
export type Messages = typeof en;

const ru: Messages = {
  ...uiMessages.ru,
  login: ruLogin,
  pages: ruPages,
};

type MessageTree = { [key: string]: string | MessageTree };

/** `over` laid on `base`, key by key, so a text missing from `over` shows from `base` (NFR-02). */
function overlay(base: MessageTree, over: MessageTree): MessageTree {
  const result: MessageTree = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const under = base[key];
    result[key] =
      typeof value === 'object' && typeof under === 'object'
        ? overlay(under, value)
        : value;
  }
  return result;
}

const RU_OVER_EN = overlay(en, ru);

/** The catalog sent to the browser for `locale`: Russian is laid over English. */
export function catalogOf(locale: Locale): Messages {
  // Same keys as `en` by construction: `overlay` keeps every key of its base.
  return locale === 'ru' ? (RU_OVER_EN as Messages) : en;
}
