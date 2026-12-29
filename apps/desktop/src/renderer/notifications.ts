import { createStore } from 'zustand/vanilla';
import type {
  AppNotifications,
  NotificationsState,
  NotificationsStore,
} from '@overture-os/ui';
import { logger } from './logger';

/** Windows notifications, shown by the main process. */
export const windowsNotifications: AppNotifications = {
  // Only Windows can forbid showing them, and it does not tell the app.
  permission: () => 'granted',
  show: (notification) => window.desktop.showNotification(notification),
  close: (key) => {
    window.desktop
      .closeNotification(key)
      .catch((error: unknown) =>
        logger.error('notification not closed', { key, error }),
      );
  },
  onClick: (listener) => window.desktop.onNotificationClick(listener),
};

/** The app asks for no permission and subscribes to no push. */
export const createNotificationsStore = (): NotificationsStore =>
  Object.assign(
    createStore<NotificationsState>()(() => ({
      permission: 'granted',
      pushSupported: false,
      device: 'idle',
      offerDismissed: true,
      messageAccepted: false,
    })),
    {
      refresh: async () => {},
      connect: async () => {},
      sendTest: async () => 'unreachable' as const,
      endpoint: async () => null,
      ask: async () => 'granted' as const,
      dismissOffer: () => {},
      noteMessageAccepted: () => {},
    },
  );
