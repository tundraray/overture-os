'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';

import { conversationName } from '@overture-os/client';
import {
  levelAllows,
  levelAllowsNotice,
  threadPath,
  type CurrentUser,
  type LiveEvent,
  type Notice,
  type ThreadSummary,
} from '@overture-os/contracts';

import { useAppPlatform } from './app-platform';
import { namedAssistant } from './lib/shell/use-assistant';

type LiveAttention = Extract<LiveEvent, { type: 'attention' }>['data'];

export type AttentionNotificationsInput = {
  /** The live events that become notifications; the object stays the same between renders. */
  live: {
    onAttention: (listener: (attention: LiveAttention) => void) => () => void;
    onNotice: (listener: (notice: Notice) => void) => () => void;
  };
  /** The conversation on the main screen. */
  openThreadId: string | undefined;
  /** The signed-in person; `null` until read. */
  user: CurrentUser | null;
  getThread: (threadId: string) => Promise<ThreadSummary>;
  /** Goes to the address a clicked notification leads to. */
  openPath: (path: string) => void;
  logger: Pick<Console, 'info' | 'error'>;
};

/** Why an event is dropped before the conversation is read: no permission, or the person looks at it now. */
export type AttentionSkip = 'no_permission' | 'on_view';

/** The checks that run before any read, so an app without permission sends no request. `null` — read the conversation. */
export function skipBeforeRead({
  permission,
  onView,
}: {
  permission: NotificationPermission;
  onView: boolean;
}): AttentionSkip | null {
  if (permission !== 'granted') return 'no_permission';
  if (onView) return 'on_view';
  return null;
}

/** Why a notice is not shown; `null` — it is. */
function noticeSkip(
  permission: NotificationPermission,
  user: CurrentUser | null,
): string | null {
  if (permission !== 'granted') return 'no_permission';
  if (user === null) return 'user_not_read';
  return levelAllowsNotice(user.notificationLevel) ? null : 'level';
}

/** The title and body of a notice; a kind without its branch fails the type check. */
function useNoticeTexts() {
  const shell = useTranslations('shell.notifications.notice');
  const schedules = useTranslations('schedules.refusals');
  return (notice: Notice): { title: string; body: string } => {
    switch (notice.kind) {
      case 'schedule_refused':
        return {
          title: notice.name,
          body: shell('schedule_refused', {
            reason: schedules(notice.refusal),
          }),
        };
      case 'mcp_connection': {
        const { server, event, schedules: named, moreSchedules: more } = notice;
        const body = shell(`mcp_connection.${event}.body`);
        const names = named
          .map((name) => shell('mcp_connection.scheduleName', { name }))
          .join(', ');
        return {
          title: shell(`mcp_connection.${event}.title`, { server }),
          body:
            named.length === 0
              ? body
              : `${body}\n${shell('mcp_connection.schedules', { count: named.length + more, names, more })}`,
        };
      }
    }
  };
}

/**
 * Mounted once in the shell, it turns `attention` into a system notification keyed by the conversation, so a new event
 * of the conversation replaces the previous one. The title is the conversation's name, the body the
 * event, nothing of the reply. A click brings the app forward and opens the conversation; opening a conversation closes
 * the notification shown about it. A `notice` becomes a notification keyed by its page's address, shown even with that
 * page on view; its click leads to the page, and opening the page leaves the notification. Every decision is logged
 * with ids, the event or the kind and the address, never the title.
 */
export function useAttentionNotifications(
  input: AttentionNotificationsInput,
): void {
  const { live, openThreadId } = input;
  const platform = useAppPlatform();
  const { notifications } = platform;
  const t = useTranslations('shell');
  const noticeTexts = useNoticeTexts();
  const tBuiltin = useTranslations('common.builtinNames');

  // The listeners are subscribed once; this ref gives them the current screen, person, language and app.
  const current = { ...input, platform, t, tBuiltin, noticeTexts };
  const latest = useRef(current);
  useEffect(() => {
    latest.current = current;
  });

  useEffect(() => {
    if (openThreadId !== undefined) notifications.close(openThreadId);
  }, [notifications, openThreadId]);

  useEffect(
    () =>
      notifications.onClick((key) => {
        const { platform: app, openPath } = latest.current;
        app.focusWindow();
        openPath(key.startsWith('/') ? key : threadPath(key));
      }),
    [notifications],
  );

  useEffect(() => {
    let released = false;

    const handleAttention = async ({
      threadId,
      event,
    }: LiveAttention): Promise<void> => {
      const { logger, user, getThread, ...screen } = latest.current;
      const skip = skipBeforeRead({
        permission: notifications.permission(),
        onView: screen.openThreadId === threadId && screen.platform.isInView(),
      });
      if (skip !== null || user === null) {
        logger.info('attention: not shown', {
          threadId,
          event,
          reason: skip ?? 'user_not_read',
        });
        return;
      }
      try {
        const thread = await getThread(threadId);
        if (released) {
          logger.info('attention: not shown', {
            threadId,
            event,
            reason: 'shell_released',
          });
          return;
        }
        const levels = {
          threadLevel: thread.notificationLevel,
          userLevel: user.notificationLevel,
        };
        if (!levelAllows({ ...levels, event })) {
          logger.info('attention: not shown', {
            threadId,
            event,
            reason: 'level',
            ...levels,
          });
          return;
        }
        const { t: translate, tBuiltin: builtinName } = latest.current;
        await notifications.show({
          key: threadId,
          title: conversationName(
            { id: threadId, title: thread.title },
            namedAssistant(user.assistant, builtinName('assistant')),
            translate('thread.untitled'),
          ),
          body: translate(`notifications.event.${event}`),
        });
        logger.info('attention: shown', { threadId, event });
      } catch (error) {
        logger.error('attention: notification failed', {
          threadId,
          event,
          error,
        });
      }
    };

    const handleNotice = async (notice: Notice): Promise<void> => {
      const { logger, user, noticeTexts: textsOf } = latest.current;
      const { kind, path } = notice;
      const reason = noticeSkip(notifications.permission(), user);
      if (reason !== null) {
        logger.info('notice: not shown', { kind, path, reason });
        return;
      }
      try {
        await notifications.show({ key: path, ...textsOf(notice) });
        logger.info('notice: shown', { kind, path });
      } catch (error) {
        logger.error('notice: notification failed', { kind, path, error });
      }
    };

    const unsubscribers = [
      live.onAttention((attention) => void handleAttention(attention)),
      live.onNotice((notice) => void handleNotice(notice)),
    ];
    return () => {
      released = true;
      for (const unsubscribe of unsubscribers) unsubscribe();
    };
  }, [live, notifications]);
}
