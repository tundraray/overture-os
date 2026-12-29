import { uiMessages } from '@overture-os/ui';
import enAccount from './translations/en/account.json';
import enLibrary from './translations/en/library.json';
import enLogin from './translations/en/login.json';
import enPages from './translations/en/pages.json';
import enSpace from './translations/en/space.json';
import ruAccount from './translations/ru/account.json';
import ruLibrary from './translations/ru/library.json';
import ruLogin from './translations/ru/login.json';
import ruPages from './translations/ru/pages.json';
import ruSpace from './translations/ru/space.json';
import type { Locale } from './pick-locale';

/**
 * Every text of every language, for the server only: a browser module takes only types from here, since `LocaleRoot`
 * sends the page the catalogue of its language. One entry per screen area; an area is a next-intl namespace. Each
 * language has its folder in `./translations`, with one file per area under the same name: `en/<area>.json` and
 * `ru/<area>.json`. A new area is registered here.
 */
const en = {
  ...uiMessages.en,
  account: {
    ...uiMessages.en.account,
    ...enAccount,
    theme: { ...enAccount.theme, ...uiMessages.en.account.theme },
    connections: {
      ...enAccount.connections,
      ...uiMessages.en.account.connections,
    },
    notifications: {
      ...enAccount.notifications,
      ...uiMessages.en.account.notifications,
    },
  },
  library: {
    ...uiMessages.en.library,
    ...enLibrary,
    screen: { ...uiMessages.en.library.screen, ...enLibrary.screen },
    memory: { ...uiMessages.en.library.memory, ...enLibrary.memory },
    row: { ...enLibrary.row, ...uiMessages.en.library.row },
    scripts: { ...enLibrary.scripts, ...uiMessages.en.library.scripts },
    skillFields: {
      ...enLibrary.skillFields,
      ...uiMessages.en.library.skillFields,
    },
    card: { ...enLibrary.card, ...uiMessages.en.library.card },
  },
  login: enLogin,
  pages: enPages,
  space: enSpace,
};

/** The English catalog sets the type, so `tsc` rejects a Russian catalog missing a key. */
export type Messages = typeof en;

const ru: Messages = {
  ...uiMessages.ru,
  account: {
    ...uiMessages.ru.account,
    ...ruAccount,
    theme: { ...ruAccount.theme, ...uiMessages.ru.account.theme },
    connections: {
      ...ruAccount.connections,
      ...uiMessages.ru.account.connections,
    },
    notifications: {
      ...ruAccount.notifications,
      ...uiMessages.ru.account.notifications,
    },
  },
  library: {
    ...uiMessages.ru.library,
    ...ruLibrary,
    screen: { ...uiMessages.ru.library.screen, ...ruLibrary.screen },
    memory: { ...uiMessages.ru.library.memory, ...ruLibrary.memory },
    row: { ...ruLibrary.row, ...uiMessages.ru.library.row },
    scripts: { ...ruLibrary.scripts, ...uiMessages.ru.library.scripts },
    skillFields: {
      ...ruLibrary.skillFields,
      ...uiMessages.ru.library.skillFields,
    },
    card: { ...ruLibrary.card, ...uiMessages.ru.library.card },
  },
  login: ruLogin,
  pages: ruPages,
  space: ruSpace,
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
