import { THEME_COOKIE, type ThemeId } from '@overture-os/contracts';
import { paintTheme, readTheme } from '@overture-os/ui';

import { logger } from '@/lib/logger';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Paints the page in the theme and keeps it in the cookie. */
export function chooseTheme(id: ThemeId): void {
  const previous = readTheme();
  paintTheme(id);
  document.cookie = `${THEME_COOKIE}=${id}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
  logger.info('theme: chosen', { previous, theme: id });
}
