/**
 * The sidebar's per-device settings (shell-layout design-web KD-4): the cookie names, the width limits and the pure
 * rules over them. A plain module, without `'use client'`, so the `(chat)` server layout and the sidebar provider
 * read the same values (pre-paint-preference.md).
 */

export const SIDEBAR_STATE_COOKIE = 'sidebar_state';
export const SIDEBAR_WIDTH_COOKIE = 'sidebar_width';
/** Both cookies live as long (Design Doc, Contract Definitions). */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** The sidebar card's width in px (chat-shell UXRD, «Размеры оболочки», SB-15). */
export const SIDEBAR_MIN_WIDTH = 240;
export const SIDEBAR_MAX_WIDTH = 460;
export const SIDEBAR_DEFAULT_WIDTH = 320;

/** The feed never gets narrower than this beside the sidebar and the workspace (D-18). */
export const FEED_MIN_WIDTH = 480;

/** The sidebar card's left border and the content card's two side borders. */
const CARD_BORDERS = 3;

/** `sidebar_state`: only `false` collapses; no cookie keeps the sidebar open. */
export function parseSidebarOpen(value: string | undefined): boolean {
  return value !== 'false';
}

/** `sidebar_width`: a number out of 240–460 is drawn at the nearer limit, anything else at 320 (FR-05). */
export function parseSidebarWidth(value: string | undefined): number {
  const width =
    value === undefined || value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)),
  );
}

/** The width the handle may set: within 240–460 and the room the window leaves, never below 240 (Invariant 2). */
export function clampSidebarWidth(width: number, room: number): number {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, room, Math.round(width)),
  );
}

type ShellWidths = {
  /** The sidebar column as drawn now (0 while collapsed). */
  sidebar: number;
  /** The content column `main`. */
  main: number;
  /** The open workspace with its handle line; 0 while it is closed. */
  workspace: number;
};

/** The widest sidebar that still leaves the feed its 480 px beside the workspace (D-18). */
export function sidebarRoom({ sidebar, main, workspace }: ShellWidths): number {
  return sidebar + main - CARD_BORDERS - FEED_MIN_WIDTH - workspace;
}

/**
 * The drawn width as CSS, so it holds from the first frame without a measure in JS: the saved width, narrowed by
 * the window less the rail, the frame edge, the borders, the feed and the open workspace, never below 240 px. The
 * sidebar yields first (D-18). `--sidebar-saved` and `--workspace-width` are set on the shell root.
 */
export const SIDEBAR_DRAWN_WIDTH = `max(${SIDEBAR_MIN_WIDTH}px, min(var(--sidebar-saved), 100vw - var(--rail-width) - var(--frame-edge) - ${CARD_BORDERS + FEED_MIN_WIDTH}px - var(--workspace-width, 0px)))`;
