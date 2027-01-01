import {
  CurrentUserSchema,
  type AssistantNameBody,
  type CurrentUser,
  type Language,
  type LanguageBody,
  type NewsSeenBody,
  type NotificationLevel,
  type NotificationLevelBody,
  type PasswordChangeBody,
  type ThemeBody,
  type ThemeId,
  type TimeZoneBody,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

export const userApi = {
  me: (): Promise<CurrentUser> =>
    apiRequest({ path: '/api/auth/me', schema: CurrentUserSchema }),
  /** 204; 400 `VALIDATION_FAILED` for a zone outside the IANA database. */
  saveTimeZone: (timeZone: string): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/time-zone',
      method: 'PUT',
      body: { timeZone } satisfies TimeZoneBody,
    }),
  /** 204; the newest "What's new" entry the user has seen. */
  saveNewsSeen: (newsSeenId: string): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/news-seen',
      method: 'PUT',
      body: { newsSeenId } satisfies NewsSeenBody,
    }),
  /** 204; the user finished or skipped the first-run tour. */
  saveTourDone: (): Promise<void> =>
    apiRequest({ path: '/api/auth/me/tour-done', method: 'PUT' }),
  /** 204; 400 `VALIDATION_FAILED` carries `reason` (`wrong_current_password`, `weak_password`, `not_local_account`). */
  changePassword: (body: PasswordChangeBody): Promise<void> =>
    apiRequest({ path: '/api/auth/password/change', method: 'POST', body }),
  /** 204 with the `aos_locale` cookie of the choice; 400 `VALIDATION_FAILED` for a language outside the set. */
  saveLanguage: (language: Language): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/language',
      method: 'PUT',
      body: { language } satisfies LanguageBody,
    }),
  /** 204; the user's default notification level. */
  saveNotificationLevel: (level: NotificationLevel): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/notification-level',
      method: 'PUT',
      body: { level } satisfies NotificationLevelBody,
    }),
  /** 204 without a cookie: the app keeps the theme itself; null — as in the organisation. */
  saveTheme: (theme: ThemeId | null): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/theme',
      method: 'PUT',
      body: { theme } satisfies ThemeBody,
    }),
  /** 204; an empty name brings the default back; 400 `VALIDATION_FAILED` for a name over the limit. */
  saveAssistantName: (name: string): Promise<void> =>
    apiRequest({
      path: '/api/auth/me/assistant-name',
      method: 'PUT',
      body: { name } satisfies AssistantNameBody,
    }),
};
