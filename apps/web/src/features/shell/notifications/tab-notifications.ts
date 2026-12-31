import type { AppNotifications } from '@overture-os/ui';

/** The notifications this browser tab shows itself; with the key as `tag`, one replaces the other in every tab. */
export function createTabNotifications(): AppNotifications {
  const shown = new Map<string, Notification>();
  const listeners = new Set<(key: string) => void>();
  return {
    permission: () =>
      'Notification' in window ? Notification.permission : 'denied',
    async show({ key, title, body }) {
      const notification = new Notification(title, { body, tag: key });

      notification.onclick = () => {
        notification.close();
        for (const listener of listeners) listener(key);
      };

      shown.get(key)?.close();
      shown.set(key, notification);

      notification.onclose = () => {
        if (shown.get(key) === notification) shown.delete(key);
      };
    },
    close(key) {
      shown.get(key)?.close();
      shown.delete(key);
    },
    onClick(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}
