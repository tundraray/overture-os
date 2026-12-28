/** The attribute on `<html>` that selects the theme block; the head script of the root layout sets it too. */
export const THEME_ATTRIBUTE = 'data-theme';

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
