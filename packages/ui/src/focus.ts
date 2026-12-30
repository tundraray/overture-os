import {
  SETTINGS_ANCHORS,
  THEME_SECTION_ID,
  threadIdOf,
  type SettingsAnchor,
} from '@overture-os/client';

import type { AppLogger } from './app-platform';
import { isFinePointer } from './use-media-query';

/**
 * Where focus lands after a shell transition (UXRD 7.4). 'beside-composer' is the field of the beside conversation's
 * tab: a search for 'composer' returns the first field of the document, the main one (feed-widgets design-beside.md, KD-5).
 */
export type FocusTarget =
  | 'composer'
  | 'beside-composer'
  | 'page-title'
  | 'theme-picker'
  | 'folder'
  | `heading:${SettingsAnchor}`;

/** Frames to wait for the target of the new view to render before giving up (about half a second). */
const MAX_FRAMES = 30;

/** Frames the focused target is watched (about five seconds): long enough for a route's server round trip. */
const SETTLE_FRAMES = 300;

/** 'composer' → [data-shell-focus="composer"] (ComposerPrimitive.Input), the same for 'beside-composer', 'page-title' → [data-shell-focus="page-title"] (h1, tabIndex -1), 'theme-picker' → the checked theme card on "My access", 'folder' → the button that chooses a folder, 'heading:<anchor>' → the heading of a setting group (`settingsHeading`). */
export const shellTargetElement = (target: FocusTarget): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-shell-focus="${target}"]`);

/** Marks the app's row of open screens in the shell's header. */
export const WINDOW_TABS_ATTRIBUTE = 'data-window-tabs';

/** Focus stands on the tab of the screen on view: the person chose it there, or closed another one. */
const isOnSelectedTab = (): boolean =>
  document.activeElement?.matches(
    `[${WINDOW_TABS_ATTRIBUTE}] [role="tab"][aria-selected="true"]`,
  ) ?? false;

/**
 * Focuses after the next paint so the target of the new view exists. A screen that opens leaves focus on its own
 * window tab; `byCommand` — the person asked for the target — takes it from there too.
 */
export function focusShellTarget(
  target: FocusTarget,
  logger: AppLogger,
  { byCommand = false }: { byCommand?: boolean } = {},
): void {
  let settleFramesLeft = SETTLE_FRAMES;
  const search = (framesLeft: number, focusLost = false): void => {
    // Another focus since then speaks for the new view.
    if (focusLost && document.activeElement !== document.body) return;
    const element = shellTargetElement(target);
    if (element !== null) {
      if (!byCommand && isOnSelectedTab()) return;
      element.focus();
      requestAnimationFrame(() => watch(element));
      return;
    }
    if (framesLeft === 0) {
      // A conversation that takes no message now (a test run working or over, a training) has no composer.
      if (target === 'composer') {
        focusShellTarget('page-title', logger, { byCommand });
        return;
      }
      logger.warn('[web-shell] focus target is not rendered', { target });
      return;
    }
    requestAnimationFrame(() => search(framesLeft - 1, focusLost));
  };
  // A click starts the focus before the route changes, so the outgoing view's target (a page's
  // composer or h1) can take it first; when that view is replaced, focus falls to <body> and moves on to
  // the new view's target. Focus the user moved elsewhere ends the watch.
  const watch = (element: HTMLElement): void => {
    settleFramesLeft -= 1;
    if (settleFramesLeft === 0) return;
    if (!element.isConnected && document.activeElement === document.body) {
      search(MAX_FRAMES, true);
      return;
    }
    if (document.activeElement === element)
      requestAnimationFrame(() => watch(element));
  };
  requestAnimationFrame(() => search(MAX_FRAMES));
}

/** What makes a setting group's heading the focus target of its anchor; with `outline-none`, as the page title. */
export const settingsHeading = (anchor: SettingsAnchor) =>
  ({ tabIndex: -1, 'data-shell-focus': `heading:${anchor}` }) as const;

/** Where an anchor of a setting group leads focus: the checked theme card for "Theme" (TP-02), else the group's heading. */
export const anchorFocusTarget = (anchor: SettingsAnchor): FocusTarget =>
  anchor === THEME_SECTION_ID ? 'theme-picker' : `heading:${anchor}`;

/** The focus target of a page address's hash (`#theme`); null for no hash or one that is no setting group's. */
export function hashFocusTarget(hash: string): FocusTarget | null {
  const anchor = SETTINGS_ANCHORS.find((candidate) => `#${candidate}` === hash);
  return anchor === undefined ? null : anchorFocusTarget(anchor);
}

/** Where an address opened from outside the page leads focus: a conversation's field, a setting group, otherwise the page's `h1`. */
export function focusTargetOf(address: string): FocusTarget {
  const { pathname, hash } = new URL(address, window.location.origin);
  if (threadIdOf(pathname) !== undefined) return 'composer';
  return hashFocusTarget(hash) ?? 'page-title';
}

/** "New chat" and the cases that follow its pointer rule: the composer with a fine pointer, HD-03 otherwise. */
export const focusAfterNewChat = (logger: AppLogger): void =>
  focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger, {
    byCommand: true,
  });
