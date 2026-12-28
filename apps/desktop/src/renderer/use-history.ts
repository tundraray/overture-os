import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import {
  createCoalescedRunner,
  createHistoryPlacesStore,
  createNotificationCentreStore,
  isSearchActive,
  type SearchStore,
} from '@overture-os/client';
import type { ThreadListItem } from '@overture-os/contracts';

function followHistory(refresh: () => void, deleted?: (id: string) => void) {
  window.addEventListener('focus', refresh);
  const off = window.desktop.onEvent((watchedId, event) => {
    if (event.type === 'ready') {
      refresh();
      return;
    }
    if (event.type !== 'change') return;
    const { kind, threadId } = event.data;
    if (kind === 'deleted' && threadId !== watchedId) deleted?.(threadId);
    if (kind === 'summary' || kind === 'deleted' || kind === 'state') refresh();
  });
  return () => {
    window.removeEventListener('focus', refresh);
    off();
  };
}

export function useHistory(
  connected: boolean,
  deleted: (id: string) => void,
  search: SearchStore,
  toasterId: string,
) {
  const t = useTranslations('shell.thread');
  const [history, setHistory] = useState<ThreadListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [{ runner, places, notifications, reload }] = useState(() => {
    const places = createHistoryPlacesStore({
      api: window.desktop,
      notify: (failure) => toast.error(t(failure), { toasterId }),
      onSaved: () => void runner.request(),
    });
    const runner = createCoalescedRunner(
      async () => {
        try {
          const first = await window.desktop.listThreads();
          const items = [
            ...(first.pinned ?? []),
            ...(first.sections?.flatMap((section) => section.threads) ?? []),
            ...first.threads,
          ];
          let cursor = first.nextCursor;
          while (cursor) {
            const page = await window.desktop.listThreads({ cursor });
            items.push(...page.threads);
            cursor = page.nextCursor;
          }
          places.readFirstPage({
            pinned: first.pinned ?? [],
            sections: first.sections ?? [],
          });
          setHistory(items);
          setFailed(false);
          if (isSearchActive(search.getState())) search.retry();
        } catch {
          setFailed(true);
        }
      },
      { minIntervalMs: 0 },
    );
    const notifications = createNotificationCentreStore({
      api: {
        listThreads: window.desktop.listThreads,
        markAllSeen: async () => {
          await window.desktop.markAllSeen();
          void runner.request();
        },
      },
      subscribe: followHistory,
    });
    const reload = () => {
      notifications.refresh();
      return runner.request();
    };
    return { runner, places, notifications, reload };
  });
  useEffect(() => {
    if (!connected) return;
    void runner.request();
    const stopNotifications = notifications.follow();
    const off = followHistory(() => void runner.request(), deleted);
    return () => {
      off();
      stopNotifications();
      runner.cancel();
    };
  }, [connected, deleted, runner, notifications]);
  return {
    history,
    places,
    notifications,
    failed,
    reload,
  };
}
