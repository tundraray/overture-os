'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { levelAllows, type AttentionEvent } from '@overture-os/contracts';
import { describeApiError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import type { LiveAttention } from '@/lib/live/live-store';
import { logger } from '@/lib/logger';
import type { NotificationPermissionState } from '@/features/shell/notifications/notifications-store';
import { NOTIFICATIONS_SECTION_ID } from '@/features/account/notifications-section';
import { ACCOUNT_PATH, parseShellRoute, threadPath } from '@/lib/shell-route';
import { leaveThenGo, useShellServices } from '../shell-actions';

/** The message `/sw.js` posts to a window when its notification is clicked (attention-push KD-3, DC-8). */
const PushClickSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attention'), threadId: z.uuid() }),
  z.object({ kind: z.literal('test') }),
]);

/** Why an event is dropped before the conversation is read: no permission, or the tab shows it on view. */
export type AttentionSkip = 'no_permission' | 'on_view';

/**
 * The first two checks of live-feed design-web.md, C3: they run before any
 * read, so a tab without permission sends no request. `null` — read the conversation.
 */
export function skipBeforeRead({
  permission,
  onView,
}: {
  permission: NotificationPermissionState;
  onView: boolean;
}): AttentionSkip | null {
  if (permission !== 'granted') return 'no_permission';
  if (onView) return 'on_view';
  return null;
}

/**
 * KD-5 of live-feed design-web.md: mounted once in the shell, it turns `attention` into a browser notification with
 * the conversation's id as `tag`, so the same conversation's notification replaces the previous one in every tab
 * (AC-09.2). The title is the conversation's title or "New chat", the body one event of MC-10, nothing of the
 * reply. A click brings the tab forward and opens the conversation through the ordinary navigation (asking about
 * unsaved changes first), focus in the composer; opening a conversation closes the notification this tab showed
 * about it. Every decision is logged with ids and the event, never the title.
 */
export function useAttentionNotifications(): void {
  const { live, notifications, currentUser, apiClient, leaveGuard } =
    useShellServices();
  const t = useTranslations('shell');
  const router = useRouter();
  const route = parseShellRoute(usePathname());
  const openThreadId = route.kind === 'chat' ? route.threadId : undefined;

  // The listener is subscribed once; these refs give it the current screen, language and router.
  const openRef = useRef(openThreadId);
  const tRef = useRef(t);
  const routerRef = useRef(router);
  const shown = useRef(new Map<string, Notification>());
  useEffect(() => {
    openRef.current = openThreadId;
    tRef.current = t;
    routerRef.current = router;
  });

  // A change in the site settings shows when the employee comes back to the tab (UXRD LF-04).
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') void notifications.refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [notifications]);

  // FR-09: opening a conversation closes the notification this tab showed about it, and the one the service worker
  // showed from a push (attention-push DC-9).
  useEffect(() => {
    if (openThreadId === undefined) return;
    shown.current.get(openThreadId)?.close();
    shown.current.delete(openThreadId);
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .getRegistration()
      .then((registration) =>
        registration?.getNotifications({ tag: openThreadId }),
      )
      .then((notifications) => {
        for (const notification of notifications ?? []) notification.close();
      })
      .catch((error: unknown) => {
        logger.error('attention: closing the push notification failed', {
          threadId: openThreadId,
          error: error instanceof Error ? error.name : 'unknown',
        });
      });
  }, [openThreadId]);

  useEffect(() => {
    const open = (threadId: string): void => {
      window.focus();
      leaveThenGo(leaveGuard, () => {
        routerRef.current.push(threadPath(threadId));
        focusShellTarget('composer');
      });
    };

    // The test notification leads to its section on "My access" (attention-push DC-8).
    const openNotificationsSection = (): void => {
      window.focus();
      leaveThenGo(leaveGuard, () => {
        routerRef.current.push(`${ACCOUNT_PATH}#${NOTIFICATIONS_SECTION_ID}`);
        focusShellTarget('notifications-heading');
      });
    };

    const show = (
      threadId: string,
      title: string | null,
      event: AttentionEvent,
    ): void => {
      const translate = tRef.current;
      const notification = new Notification(
        title ?? translate('thread.untitled'),
        {
          body: translate(`notifications.event.${event}`),
          tag: threadId,
        },
      );
      shown.current.get(threadId)?.close();
      shown.current.set(threadId, notification);
      notification.onclick = () => {
        notification.close();
        open(threadId);
      };
      notification.onclose = () => {
        if (shown.current.get(threadId) === notification)
          shown.current.delete(threadId);
      };
    };

    const handle = async ({
      threadId,
      event,
    }: LiveAttention): Promise<void> => {
      const skip = skipBeforeRead({
        permission: notifications.getState().permission,
        onView:
          openRef.current === threadId &&
          document.visibilityState === 'visible',
      });
      if (skip !== null) {
        logger.info('attention: not shown', { threadId, event, reason: skip });
        return;
      }
      const user = currentUser.getState().user;
      if (user === null) {
        logger.info('attention: not shown', {
          threadId,
          event,
          reason: 'user_not_read',
        });
        return;
      }
      try {
        const thread = await apiClient.getThread(threadId);
        if (
          !levelAllows({
            threadLevel: thread.notificationLevel,
            userLevel: user.notificationLevel,
            event,
          })
        ) {
          logger.info('attention: not shown', {
            threadId,
            event,
            reason: 'level',
            threadLevel: thread.notificationLevel,
            userLevel: user.notificationLevel,
          });
          return;
        }
        show(threadId, thread.title, event);
        logger.info('attention: shown', { threadId, event });
      } catch (error) {
        logger.error('attention: notification failed', {
          threadId,
          event,
          ...describeApiError(error),
          error,
        });
      }
    };

    // Attention-push KD-3: a click on a push reaches the tab as a message of this site's service worker — only
    // `navigator.serviceWorker` receives them — and takes the same path as a click on the tab's own notification.
    const onWorkerMessage = (message: MessageEvent<unknown>): void => {
      const click = PushClickSchema.safeParse(message.data);
      if (!click.success) return;
      if (click.data.kind === 'test') {
        logger.info('attention: test push clicked');
        openNotificationsSection();
        return;
      }
      logger.info('attention: push clicked', { threadId: click.data.threadId });
      open(click.data.threadId);
    };
    const worker =
      'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
    worker?.addEventListener('message', onWorkerMessage);
    const unsubscribe = live.onAttention((attention) => void handle(attention));
    return () => {
      unsubscribe();
      worker?.removeEventListener('message', onWorkerMessage);
    };
  }, [live, notifications, currentUser, apiClient, leaveGuard]);
}
