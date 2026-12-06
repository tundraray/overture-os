import { describe, expect, it } from 'vitest';
import {
  clampSidebarWidth,
  parseSidebarWidth,
  sidebarRoom,
} from '@/lib/shell/sidebar-settings';

// AC-05.1, AC-05.2, Security «Input Validation»: the saved width stays in 240–460, a broken cookie draws 320 px,
// and the handle never takes the feed below 480 px.
describe('sidebar width', () => {
  it.each([
    ['no cookie', undefined, 320],
    ['an empty value', '', 320],
    ['a non-numeric value', '300px', 320],
    ['below the limit', '120', 240],
    ['above the limit', '900', 460],
    ['within the limits', '377', 377],
  ])('reads %s', (_, cookie, width) => {
    expect(parseSidebarWidth(cookie)).toBe(width);
  });

  it.each([
    // The window leaves room: the handle's width is kept, within 240–460.
    ['a wide window', { sidebar: 320, main: 904, workspace: 0 }, 400, 400],
    [
      'a wide window, past the limit',
      { sidebar: 320, main: 904, workspace: 0 },
      600,
      460,
    ],
    // 1280 px with the workspace at 400 px: room 341 px.
    [
      'an open workspace',
      { sidebar: 320, main: 904, workspace: 400 },
      400,
      341,
    ],
    // 775 px window: rail 48 and edge 8 leave 719 px, the room is 236 px — the sidebar stands at 240 px.
    [
      'a 768–779 px window',
      { sidebar: 240, main: 479, workspace: 0 },
      300,
      240,
    ],
  ])('clamps the handle on %s', (_, widths, dragged, width) => {
    expect(clampSidebarWidth(dragged, sidebarRoom(widths))).toBe(width);
  });
});
