import type { ShellSections } from '@overture-os/ui';

/** The admin panel opens in the browser, so the window never shows its menu. */
export const DESKTOP_SECTIONS: ShellSections = { AdminSidebarNav: () => null };
