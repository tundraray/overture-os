import { isDraftKey } from '@overture-os/client';
import type { ThemeId } from '@overture-os/contracts';
import {
  THEME_ATTRIBUTE,
  parseSidebarOpen,
  parseSidebarWidth,
} from '@overture-os/ui';

/** The employee who signed in last. */
const USER_KEY = 'aos_window_user';
/** The address the last employee was at when the session expired. */
const ADDRESS_KEY = 'aos_window_address';
/** `first-mode.js` reads it before the first frame. */
const THEME_KEY = 'aos_window_theme';
const SIDEBAR_OPEN_KEY = 'aos_sidebar_open';
const SIDEBAR_WIDTH_KEY = 'aos_sidebar_width';

export const saveAddress = (address: string): void =>
  localStorage.setItem(ADDRESS_KEY, address);

/** Puts the colour theme on the page and keeps it for the next start. */
export function chooseTheme(theme: ThemeId): void {
  document.documentElement.setAttribute(THEME_ATTRIBUTE, theme);
  localStorage.setItem(THEME_KEY, theme);
}

/** The page of nobody: the default theme, as Web shows it after signing out. */
export function forgetTheme(): void {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  localStorage.removeItem(THEME_KEY);
}

/**
 * The window's storage becomes the storage of the employee who signed in. Another employee finds in it only drafts,
 * each under the key of its author. Returns the address to come back to, once and only to the one who left it.
 */
export function enterStorage(userId: string): string | undefined {
  const address = localStorage.getItem(ADDRESS_KEY) ?? undefined;
  localStorage.removeItem(ADDRESS_KEY);
  if (localStorage.getItem(USER_KEY) === userId) return address;
  for (const key of Object.keys(localStorage))
    if (!isDraftKey(key)) localStorage.removeItem(key);
  localStorage.setItem(USER_KEY, userId);
  return undefined;
}

export const savedSidebar = () => ({
  defaultOpen: parseSidebarOpen(
    localStorage.getItem(SIDEBAR_OPEN_KEY) ?? undefined,
  ),
  defaultWidth: parseSidebarWidth(
    localStorage.getItem(SIDEBAR_WIDTH_KEY) ?? undefined,
  ),
});

export const saveSidebarOpen = (open: boolean): void =>
  localStorage.setItem(SIDEBAR_OPEN_KEY, String(open));

export const saveSidebarWidth = (width: number): void =>
  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
