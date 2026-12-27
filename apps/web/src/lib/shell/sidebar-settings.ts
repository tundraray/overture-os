/**
 * The sidebar's per-device settings (shell-layout design-web KD-4): the cookie names, the width limits and the pure
 * rules over them. A plain module, without `'use client'`, so the `(chat)` server layout and the sidebar provider
 * read the same values (pre-paint-preference.md).
 */

import { SIDEBAR_DEFAULT_WIDTH, clampSidebarWidth } from '@overture-os/ui';

export const SIDEBAR_STATE_COOKIE = 'sidebar_state';
export const SIDEBAR_WIDTH_COOKIE = 'sidebar_width';
/** Both cookies live as long (Design Doc, Contract Definitions). */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** `sidebar_state`: only `false` collapses; no cookie keeps the sidebar open. */
export function parseSidebarOpen(value: string | undefined): boolean {
  return value !== 'false';
}

/** `sidebar_width`: a number out of 240–460 is drawn at the nearer limit, anything else at 320 (FR-05). */
export function parseSidebarWidth(value: string | undefined): number {
  const width =
    value === undefined || value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return clampSidebarWidth(width, Infinity);
}
