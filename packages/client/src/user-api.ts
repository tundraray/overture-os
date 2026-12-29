import {
  CurrentUserSchema,
  type CurrentUser,
  type NewsSeenBody,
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

export const userApi = { me, saveTimeZone, saveNewsSeen, saveTourDone };
