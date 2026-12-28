import { uiMessages } from '@overture-os/ui';
import enAccount from './translations/en/account.json';
import enApps from './translations/en/apps.json';
import enLibrary from './translations/en/library.json';
import enLogin from './translations/en/login.json';
import enPages from './translations/en/pages.json';
import enSchedules from './translations/en/schedules.json';
import enSpace from './translations/en/space.json';
import enTracker from './translations/en/tracker.json';
import ruAccount from './translations/ru/account.json';
import ruApps from './translations/ru/apps.json';
import ruLibrary from './translations/ru/library.json';
import ruLogin from './translations/ru/login.json';
import ruPages from './translations/ru/pages.json';
import ruSchedules from './translations/ru/schedules.json';
import ruSpace from './translations/ru/space.json';
import ruTracker from './translations/ru/tracker.json';
import type { useTranslations } from 'next-intl';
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
    ...enAccount,
    connections: {
      ...enAccount.connections,
      ...uiMessages.en.account.connections,
    },
    notifications: {
      ...enAccount.notifications,
      ...uiMessages.en.account.notifications,
    },
  },
  apps: enApps,
  library: {
    ...uiMessages.en.library,
    ...enLibrary,
    screen: { ...uiMessages.en.library.screen, ...enLibrary.screen },
  },
  login: enLogin,
  pages: enPages,
  schedules: { ...uiMessages.en.schedules, ...enSchedules },
  space: enSpace,
  tracker: { ...uiMessages.en.tracker, ...enTracker },
};

/** The English catalog sets the type, so `tsc` rejects a Russian catalog missing a key. */
export type Messages = typeof en;

/*
 * Translate functions of a namespace, for pure text functions that take one as a parameter; components take
 * `useTranslations(namespace)`.
 */
export type AgentsTranslator = ReturnType<typeof useTranslations<'agents'>>;
export type AppsTranslator = ReturnType<typeof useTranslations<'apps'>>;
export type ChatTranslator = ReturnType<typeof useTranslations<'chat'>>;
export type ErrorsTranslator = ReturnType<typeof useTranslations<'errors'>>;
export type FormatsTranslator = ReturnType<typeof useTranslations<'formats'>>;
export type LibraryTranslator = ReturnType<typeof useTranslations<'library'>>;
export type SchedulesTranslator = ReturnType<
  typeof useTranslations<'schedules'>
>;
export type ShellTranslator = ReturnType<typeof useTranslations<'shell'>>;
export type ModelsTranslator = ReturnType<
  typeof useTranslations<'admin.models'>
>;
export type ServersTranslator = ReturnType<
  typeof useTranslations<'admin.servers'>
>;

const ru: Messages = {
  ...uiMessages.ru,
  account: {
    ...ruAccount,
    connections: {
      ...ruAccount.connections,
      ...uiMessages.ru.account.connections,
    },
    notifications: {
      ...ruAccount.notifications,
      ...uiMessages.ru.account.notifications,
    },
  },
  apps: ruApps,
  library: {
    ...uiMessages.ru.library,
    ...ruLibrary,
    screen: { ...uiMessages.ru.library.screen, ...ruLibrary.screen },
  },
  login: ruLogin,
  pages: ruPages,
  schedules: { ...uiMessages.ru.schedules, ...ruSchedules },
  space: ruSpace,
  tracker: { ...uiMessages.ru.tracker, ...ruTracker },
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
