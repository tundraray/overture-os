/**
 * The cookies of the sidebar's per-device settings (shell-layout design-web KD-4). A plain module, without
 * `'use client'`, so the `(chat)` server layout and the sidebar provider read the same names (pre-paint-preference.md).
 */

export const SIDEBAR_STATE_COOKIE = 'sidebar_state';
export const SIDEBAR_WIDTH_COOKIE = 'sidebar_width';
/** Both cookies live as long (Design Doc, Contract Definitions). */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;
