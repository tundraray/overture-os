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

async function me(): Promise<CurrentUser> {
  return apiRequest({ path: '/api/auth/me', schema: CurrentUserSchema });
}

/** 204; 400 `VALIDATION_FAILED` for a zone outside the IANA database (turn-context KD-7). */
async function saveTimeZone(timeZone: string): Promise<void> {
  const body: TimeZoneBody = { timeZone };
  await apiRequest({ path: '/api/auth/me/time-zone', method: 'PUT', body });
}

/** 204; the newest "What's new" entry the user has seen (news-and-tour KD-1). */
async function saveNewsSeen(newsSeenId: string): Promise<void> {
  const body: NewsSeenBody = { newsSeenId };
  await apiRequest({ path: '/api/auth/me/news-seen', method: 'PUT', body });
}

/** 204; the user finished or skipped the first-run tour (news-and-tour KD-1). */
async function saveTourDone(): Promise<void> {
  await apiRequest({ path: '/api/auth/me/tour-done', method: 'PUT' });
}

/** 204; 400 `VALIDATION_FAILED` carries `reason` (`wrong_current_password`, `weak_password`, `not_local_account`). */
async function changePassword(body: PasswordChangeBody): Promise<void> {
  await apiRequest({ path: '/api/auth/password/change', method: 'POST', body });
}

/** 204 with the `aos_locale` cookie of the choice; 400 `VALIDATION_FAILED` for a language outside the set. */
async function saveLanguage(language: Language): Promise<void> {
  const body: LanguageBody = { language };
  await apiRequest({ path: '/api/auth/me/language', method: 'PUT', body });
}

/** 204; the user's default notification level. */
async function saveNotificationLevel(level: NotificationLevel): Promise<void> {
  const body: NotificationLevelBody = { level };
  await apiRequest({
    path: '/api/auth/me/notification-level',
    method: 'PUT',
    body,
  });
}

/** 204 without a cookie: the app keeps the theme itself; null — as in the organisation. */
async function saveTheme(theme: ThemeId | null): Promise<void> {
  const body: ThemeBody = { theme };
  await apiRequest({ path: '/api/auth/me/theme', method: 'PUT', body });
}

/** 204; an empty name brings the default back; 400 `VALIDATION_FAILED` for a name over the limit. */
async function saveAssistantName(name: string): Promise<void> {
  const body: AssistantNameBody = { name };
  await apiRequest({
    path: '/api/auth/me/assistant-name',
    method: 'PUT',
    body,
  });
}

export const userApi = {
  me,
  saveTimeZone,
  saveNewsSeen,
  saveTourDone,
  changePassword,
  saveLanguage,
  saveNotificationLevel,
  saveTheme,
  saveAssistantName,
};
