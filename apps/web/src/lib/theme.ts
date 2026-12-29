import { readTheme, THEME_ATTRIBUTE } from '@overture-os/ui';
import { THEME_COOKIE, type ThemeId } from '@overture-os/contracts';
import { logger } from '@/lib/logger';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * Applies the theme to the whole page in the same frame and keeps it in the cookie (design-engine.md, KD-2).
 * Colour transitions are off for the frame of the change, as next-themes does for the mode: otherwise
 * `transition-colors` stretches the repaint over 150 ms (foundations, Motion).
 */
export function chooseTheme(id: ThemeId): void {
  const previous = readTheme();
  const noTransitions = document.createElement('style');
  noTransitions.append('*,*::before,*::after{transition:none!important}');
  document.head.append(noTransitions);
  document.documentElement.setAttribute(THEME_ATTRIBUTE, id);
  // Reading the computed style applies the new colours while transitions are still off.
  window.getComputedStyle(document.body).getPropertyValue('color');
  requestAnimationFrame(() => noTransitions.remove());
  document.cookie = `${THEME_COOKIE}=${id}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
  logger.info('theme: chosen', { previous, theme: id });
}
