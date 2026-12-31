import {
  createShellServices,
  type CreateShellServicesOptions,
  type ShellServices,
} from '@overture-os/ui';

import { logger } from '@/lib/logger';
import { createNotificationsStore } from '@/lib/shell/notifications-store';

import { pushApi } from './notifications/push-api';
import { WEB_SECTIONS } from './web-sections';

/** The shell's services of the browser tab. */
export const createWebShellServices = (
  options: Pick<
    CreateShellServicesOptions,
    'openEventSource' | 'location'
  > = {},
): ShellServices =>
  createShellServices({
    ...options,
    logger,
    notifications: createNotificationsStore({ logger, push: pushApi }),
    sections: WEB_SECTIONS,
  });
