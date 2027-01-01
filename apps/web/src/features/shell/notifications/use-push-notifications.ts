'use client';

import { useEffect } from 'react';
import { z } from 'zod';

import { NOTIFICATIONS_SECTION_ID } from '@overture-os/client';
import { ACCOUNT_PATH, threadPath } from '@overture-os/contracts';
import { useAppPlatform, useOpenPath, useShellServices } from '@overture-os/ui';

import { logger } from '@/lib/logger';

/** The message `/sw.js` posts to a window when its notification is clicked. */
const PushClickSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attention'), threadId: z.uuid() }),
  z.object({ kind: z.literal('notice'), path: z.string() }),
  z.object({ kind: z.literal('test') }),
]);

/**
 * The browser's half of notifications: the permission read again on return to the tab, the notification the service
 * worker showed from a push closed once its conversation opens, and a click on a push taken to its screen the way a
 * click on the tab's own notification is.
 */
export function usePushNotifications(openThreadId: string | undefined): void {
  const { notifications } = useShellServices();
  const { focusWindow } = useAppPlatform();
  const openPath = useOpenPath();

  // A change in the site settings shows when the user comes back to the tab.
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') void notifications.refresh();
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [notifications]);

  useEffect(() => {
    if (openThreadId === undefined || !('serviceWorker' in navigator)) return;

    navigator.serviceWorker
      .getRegistration()
      .then((registration) =>
        registration?.getNotifications({ tag: openThreadId }),
      )
      .then((shown) => {
        for (const notification of shown ?? []) notification.close();
      })
      .catch((error: unknown) => {
        logger.error('attention: closing the push notification failed', {
          threadId: openThreadId,
          error: error instanceof Error ? error.name : 'unknown',
        });
      });
  }, [openThreadId]);

  // Only `navigator.serviceWorker` receives the messages of this site's service worker.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const worker = navigator.serviceWorker;

    const open = (path: string): void => {
      focusWindow();
      openPath(path);
    };

    const onMessage = (message: MessageEvent<unknown>): void => {
      const click = PushClickSchema.safeParse(message.data);
      if (!click.success) return;

      switch (click.data.kind) {
        case 'test':
          logger.info('attention: test push clicked');
          open(`${ACCOUNT_PATH}#${NOTIFICATIONS_SECTION_ID}`);
          return;
        case 'notice':
          logger.info('notice: push clicked', { path: click.data.path });
          open(click.data.path);
          return;
        case 'attention':
          logger.info('attention: push clicked', {
            threadId: click.data.threadId,
          });

          open(threadPath(click.data.threadId));
      }
    };

    worker.addEventListener('message', onMessage);
    return () => worker.removeEventListener('message', onMessage);
  }, [focusWindow, openPath]);
}
