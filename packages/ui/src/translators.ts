import type { useTranslations } from 'use-intl';

/** What `useTranslations` returns for an area of the catalogue; a pure text function receives it as a parameter. */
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
