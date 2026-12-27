import {
  CurrentUserSchema,
  DesktopAuthorizationSchema,
  ProviderButtonListSchema,
  type CurrentUser,
  type DesktopAuthorization,
  type DesktopAuthorizeBody,
  type Language,
  type LanguageBody,
  type NewsSeenBody,
  type NotificationLevel,
  type NotificationLevelBody,
  type PasswordChangeBody,
  type PasswordSignInBody,
  type ProviderButtonList,
  type SignOutBody,
  type ThemeBody,
  type ThemeId,
  type TimeZoneBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

async function me(): Promise<CurrentUser> {
  return apiRequest({ path: '/api/auth/me', schema: CurrentUserSchema });
}

function authorizeDesktop(
  body: DesktopAuthorizeBody,
): Promise<DesktopAuthorization> {
  return apiRequest({
    path: '/api/auth/desktop/authorize',
    method: 'POST',
    body,
    schema: DesktopAuthorizationSchema,
  });
}

/** 204 also without a session; with `pushEndpoint` the server deletes this browser's subscription (attention-push KD-7). */
async function signOut(body?: SignOutBody): Promise<void> {
  await apiRequest({ path: '/api/auth/sign-out', method: 'POST', body });
}

async function providers(): Promise<ProviderButtonList> {
  return apiRequest({
    path: '/api/auth/providers',
    schema: ProviderButtonListSchema,
  });
}

/** 204 and the session cookie; 401 `INVALID_CREDENTIALS` or `ACCOUNT_DISABLED` surfaces as `http`. */
async function signInWithPassword(body: PasswordSignInBody): Promise<void> {
  await apiRequest({ path: '/api/auth/password', method: 'POST', body });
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

/** 204; the user's default notification level (live-feed design-server.md, KD-7). */
async function saveNotificationLevel(level: NotificationLevel): Promise<void> {
  const body: NotificationLevelBody = { level };
  await apiRequest({
    path: '/api/auth/me/notification-level',
    method: 'PUT',
    body,
  });
}

/** 204 without a cookie: the page keeps the theme itself (theming KD-3); null — as in the organisation. */
async function saveTheme(theme: ThemeId | null): Promise<void> {
  const body: ThemeBody = { theme };
  await apiRequest({ path: '/api/auth/me/theme', method: 'PUT', body });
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

/** The provider sign-in answers 302 to the provider, so the tab goes to this address instead of a request. */
function providerSignInUrl(providerId: string, next: string): string {
  const query = new URLSearchParams({ next }).toString();
  return `/api/auth/sign-in/${encodeURIComponent(providerId)}?${query}`;
}

export const authApi = {
  me,
  authorizeDesktop,
  signOut,
  providers,
  signInWithPassword,
  changePassword,
  saveLanguage,
  saveNotificationLevel,
  saveTheme,
  saveTimeZone,
  saveNewsSeen,
  saveTourDone,
  providerSignInUrl,
};
