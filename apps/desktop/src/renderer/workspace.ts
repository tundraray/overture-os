import type { TabRelay } from '@overture-os/client';
import type { CurrentUser } from '@overture-os/contracts';
import { createShellServices, type ShellServices } from '@overture-os/ui';

import { cliOnComputer } from './cli-on-computer';
import { logger } from './logger';
import { createNotificationsStore } from './notifications';
import { DESKTOP_SECTIONS } from './sections';
import { enterStorage, forgetTheme, saveAddress } from './window-storage';
import {
  activeAddress,
  createWindowTabs,
  type WindowTabs,
} from './window-tabs';

/** What the window holds for the signed-in employee: it is dropped whole at the end of the session. */
export type Workspace = {
  user: CurrentUser;
  tabs: WindowTabs;
  services: ShellServices;
};

/** What the employee chooses in the window and the window itself is drawn by. */
export type UserChange = Partial<Pick<CurrentUser, 'language' | 'theme'>>;

/** The app has one window, so its streams stay open while it is minimised: notifications come from them. */
const onlyWindow: TabRelay = {
  start: () => {},
  stop: () => {},
  leads: () => true,
  post: () => {},
};

/** Opens a new chat, or the tab on which the same employee's session expired. */
export const openWorkspace = (user: CurrentUser): Workspace => ({
  user,
  tabs: createWindowTabs(enterStorage(user.id)),
  services: createShellServices({
    relay: onlyWindow,
    logger,
    notifications: createNotificationsStore(),
    sections: DESKTOP_SECTIONS,
    computer: cliOnComputer,
  }),
});

/**
 * Resolves when the workspace may be dropped: each message on its way was accepted or is in its conversation's draft
 * again. An expired session leaves the address of the tab on view for its employee, signing out forgets the theme.
 */
export async function closeWorkspace(
  { tabs, services }: Workspace,
  { expired }: { expired: boolean },
): Promise<void> {
  await services.composerSeed.settled();
  if (expired) saveAddress(activeAddress(tabs.getState()));
  else forgetTheme();
}
