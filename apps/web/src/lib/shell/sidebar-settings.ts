import { z } from 'zod';

import { ProjectPreferencesSchema } from '@overture-os/contracts';

/**
 * The cookies of the sidebar's per-device settings (shell-layout design-web KD-4). A plain module, without
 * `'use client'`, so the `(chat)` server layout and the sidebar provider read the same names (pre-paint-preference.md).
 */

export const SIDEBAR_STATE_COOKIE = 'sidebar_state';
export const SIDEBAR_WIDTH_COOKIE = 'sidebar_width';
/** The marked settings of the employee's project on screen, for the first frame after a reload; only its address gets the cookie. */
export const SIDEBAR_PROJECT_COOKIE = 'sidebar_project';
/** Both cookies live as long (Design Doc, Contract Definitions). */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

const SidebarProjectSchema = z.object({
  userId: z.string().min(1),
  id: z.uuid(),
  marked: ProjectPreferencesSchema,
});
export type SidebarProject = z.infer<typeof SidebarProjectSchema>;

/** Anything but a value of this app counts as none. */
export function parseSidebarProject(
  value: string | undefined,
): SidebarProject | null {
  if (value === undefined) return null;
  try {
    return SidebarProjectSchema.parse(JSON.parse(value));
  } catch {
    return null;
  }
}
