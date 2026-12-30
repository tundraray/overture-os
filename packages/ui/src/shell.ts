import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@overture-os/contracts';

/** The sidebar card's width in pixels when nothing is saved. */
export const SIDEBAR_DEFAULT_WIDTH = 320;

/** The feed's reserved space beside the sidebar and the workspace. */
export const FEED_MIN_WIDTH = 480;

/** The sidebar card's left border and the content card's two side borders. */
const CARD_BORDERS = 3;

/**
 * The drawn width as CSS, so it holds from the first frame without a measure in JS: the saved width, narrowed by
 * the window less the rail, the frame edge, the borders, the feed and the open workspace, never below 240 px. The
 * sidebar yields first. The shell root supplies the saved width and workspace width.
 */
export const SIDEBAR_DRAWN_WIDTH = `max(${SIDEBAR_MIN_WIDTH}px, min(var(--sidebar-saved), 100vw - var(--rail-width) - var(--frame-edge) - ${CARD_BORDERS + FEED_MIN_WIDTH}px - var(--workspace-width, 0px)))`;

/** The width the handle may set: within 240–460 and the room the window leaves, never below 240. */
export function clampSidebarWidth(width: number, room: number): number {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, room, Math.round(width)),
  );
}

/** The saved state of the sidebar: only `false` collapses; nothing saved keeps the sidebar open. */
export function parseSidebarOpen(value: string | undefined): boolean {
  return value !== 'false';
}

/** The saved width: a number out of 240–460 is drawn at the nearer limit, anything else at 320 (FR-05). */
export function parseSidebarWidth(value: string | undefined): number {
  const width =
    value === undefined || value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return clampSidebarWidth(width, Infinity);
}

type ShellWidths = {
  /** The sidebar column as drawn now (0 while collapsed). */
  sidebar: number;
  /** The content column `main`. */
  main: number;
  /** The open workspace with its handle line; 0 while it is closed. */
  workspace: number;
};

/** The widest sidebar that still leaves the feed its 480 px beside the workspace. */
export function sidebarRoom({ sidebar, main, workspace }: ShellWidths): number {
  return sidebar + main - CARD_BORDERS - FEED_MIN_WIDTH - workspace;
}
