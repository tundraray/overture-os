'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import {
  ACCOUNT_PATH,
  levelAllows,
  type AttentionEvent,
  type Notice,
} from '@overture-os/contracts';
import { scheduleRefusalText } from '@/features/schedules/schedule-parts';
import type { SchedulesTranslator, ShellTranslator } from '@/i18n/catalog';
import { describeApiError } from '@/lib/api/api-request';
import {
  focusShellTarget,
  hashFocusTarget,
  type FocusTarget,
} from '@/lib/focus';
import type { LiveAttention } from '@/lib/live/live-store';
import { logger } from '@/lib/logger';
import type { NotificationPermissionState } from '@/lib/shell/notifications-store';
import {
  NOTIFICATIONS_SECTION_ID,
  parseShellRoute,
  threadPath,
} from '@/lib/shell-route';
import { leaveThenGo } from '@/lib/shell/leave-guard';
import { useShellServices } from '@/lib/shell/shell-services';

/** The message `/sw.js` posts to a window when its notification is clicked. */
const PushClickSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attention'), threadId: z.uuid() }),
  z.object({ kind: z.literal('notice'), path: z.string() }),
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

/** The title and body of a notice; a kind without its branch fails the type check. */
function noticeTexts(
  notice: Notice,
  {
    shell,
    schedules,
  }: { shell: ShellTranslator; schedules: SchedulesTranslator },
): { title: string; body: string } {
  switch (notice.kind) {
    case 'schedule_refused':
      return {
        title: notice.name,
        body: shell('notifications.notice.schedule_refused', {
          reason: scheduleRefusalText(schedules, notice.refusal),
        }),
      };
    case 'mcp_connection': {
      const { server, event, schedules: named, moreSchedules: more } = notice;
      const body = shell(`notifications.notice.mcp_connection.${event}.body`);
      const names = named
        .map((name) =>
          shell('notifications.notice.mcp_connection.scheduleName', { name }),
        )
        .join(', ');
      return {
        title: shell(`notifications.notice.mcp_connection.${event}.title`, {
          server,
        }),
        body:
          named.length === 0
            ? body
            : `${body}\n${shell('notifications.notice.mcp_connection.schedules', { count: named.length + more, names, more })}`,
      };
    }
  }
}

/**
 * Mounted once in the shell, it turns `attention` into a browser notification with
 * the conversation's id as `tag`, so the same conversation's notification replaces the previous one in every tab.
 * The title is the conversation's title or "New chat", the body the event, nothing of the reply. A click brings the
 * tab forward and opens the conversation through the ordinary navigation (asking about unsaved changes first), focus
 * in the composer; opening a conversation closes the notification this tab showed about it.
 * A `notice` becomes a notification with its page's address as `tag`, shown even with that page on view; its click
 * leads to the page the same way, and opening the page leaves the notification. Every decision is logged with ids,
 * the event or the kind and the address, never the title.
 */
export function useAttentionNotifications(): void {
  const { live, notifications, currentUser, apiClient, leaveGuard } =
    useShellServices();
  const t = useTranslations('shell');
  const tSchedules = useTranslations('schedules');
  const router = useRouter();
  const route = parseShellRoute(usePathname());
  const openThreadId = route.kind === 'chat' ? route.threadId : undefined;

  // The listener is subscribed once; these refs give it the current screen, language and router.
  const openRef = useRef(openThreadId);
  const tRef = useRef(t);
  const tSchedulesRef = useRef(tSchedules);
  const routerRef = useRef(router);
  const shown = useRef(new Map<string, Notification>());
  useEffect(() => {
    openRef.current = openThreadId;
    tRef.current = t;
    tSchedulesRef.current = tSchedules;
    routerRef.current = router;
  });

  // A change in the site settings shows when the user comes back to the tab (UXRD LF-04).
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
    const go = (path: string, target: FocusTarget): void => {
      window.focus();
      leaveThenGo(leaveGuard, () => {
        routerRef.current.push(path);
        focusShellTarget(target);
      });
    };
    const openThread = (threadId: string): void =>
      go(threadPath(threadId), 'composer');
    // Focus goes to the section the address's anchor names, otherwise to the page's `h1`.
    const openPage = (path: string): void =>
      go(
        path,
        hashFocusTarget(new URL(path, window.location.origin).hash) ??
          'page-title',
      );

    const notify = ({
      title,
      body,
      tag,
      onClick,
    }: {
      title: string;
      body: string;
      tag: string;
      onClick: () => void;
    }): Notification => {
      const notification = new Notification(title, { body, tag });
      notification.onclick = () => {
        notification.close();
        onClick();
      };
      return notification;
    };

    const show = (
      threadId: string,
      title: string | null,
      event: AttentionEvent,
    ): void => {
      const translate = tRef.current;
      const notification = notify({
        title: title ?? translate('thread.untitled'),
        body: translate(`notifications.event.${event}`),
        tag: threadId,
        onClick: () => openThread(threadId),
      });
      shown.current.get(threadId)?.close();
      shown.current.set(threadId, notification);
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

    const handleNotice = (notice: Notice): void => {
      const { kind, path } = notice;
      const skipped = (reason: string): void =>
        logger.info('notice: not shown', { kind, path, reason });
      if (notifications.getState().permission !== 'granted')
        return skipped('no_permission');
      const user = currentUser.getState().user;
      if (user === null) return skipped('user_not_read');
      // A notice has no conversation: the user's own level decides, as for a failure.
      if (
        !levelAllows({
          threadLevel: null,
          userLevel: user.notificationLevel,
          event: 'failure',
        })
      )
        return skipped('level');
      try {
        notify({
          ...noticeTexts(notice, {
            shell: tRef.current,
            schedules: tSchedulesRef.current,
          }),
          tag: path,
          onClick: () => openPage(path),
        });
        logger.info('notice: shown', { kind, path });
      } catch (error) {
        logger.error('notice: notification failed', { kind, path, error });
      }
    };

    // A click on a push reaches the tab as a message of this site's service worker — only
    // `navigator.serviceWorker` receives them — and takes the same path as a click on the tab's own notification.
    const onWorkerMessage = (message: MessageEvent<unknown>): void => {
      const click = PushClickSchema.safeParse(message.data);
      if (!click.success) return;
      if (click.data.kind === 'test') {
        logger.info('attention: test push clicked');
        openPage(`${ACCOUNT_PATH}#${NOTIFICATIONS_SECTION_ID}`);
        return;
      }
      if (click.data.kind === 'notice') {
        logger.info('notice: push clicked', { path: click.data.path });
        openPage(click.data.path);
        return;
      }
      logger.info('attention: push clicked', { threadId: click.data.threadId });
      openThread(click.data.threadId);
    };
    const worker =
      'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
    worker?.addEventListener('message', onWorkerMessage);
    const unsubscribers = [
      live.onAttention((attention) => void handle(attention)),
      live.onNotice(handleNotice),
    ];
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      worker?.removeEventListener('message', onWorkerMessage);
    };
  }, [live, notifications, currentUser, apiClient, leaveGuard]);
}
