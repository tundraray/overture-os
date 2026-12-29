import { ThemeIdSchema, type ThemeId } from '@overture-os/contracts';

/** The attribute on `<html>` that selects the theme block; the head script of the root layout sets it too. */
export const THEME_ATTRIBUTE = 'data-theme';

/** The built-in colour themes in card order (design system, Themes); each has its block in `styles.css`. */
export const THEME_IDS = ThemeIdSchema.options;

/** The theme of a page without the attribute or with an unknown one: `styles.css` puts it on `:root`. */
export const DEFAULT_THEME: ThemeId = 'graphite';

export const isThemeId = (value: unknown): value is ThemeId =>
  THEME_IDS.some((id) => id === value);

/** The theme on `<html>`; an attribute outside the list reads as the default, as the CSS draws it. */
export function readTheme(): ThemeId {
  const value = document.documentElement.getAttribute(THEME_ATTRIBUTE);
  return isThemeId(value) ? value : DEFAULT_THEME;
}

/**
 * Calls `listener` whenever the page's theme values may have changed: the theme or the mode on `<html>`, or the
 * contrast preference. Returns the unsubscribe.
 */
export function subscribeThemeChange(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [THEME_ATTRIBUTE, 'class'],
  });
  const contrast = window.matchMedia('(prefers-contrast: more)');
  contrast.addEventListener('change', listener);
  return () => {
    observer.disconnect();
    contrast.removeEventListener('change', listener);
  };
}
