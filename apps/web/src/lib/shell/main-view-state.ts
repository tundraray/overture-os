import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useAuiState } from '@assistant-ui/react';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { parseShellRoute } from '@/lib/shell-route';
import { selectMainItem } from './main-thread';
import {
  resolveMainView,
  type MainView as MainViewKind,
} from './resolve-main-view';
import { useShellServices, useShellStatus } from './shell-services';

export type MainViewState = {
  view: MainViewKind;
  routeThreadId: string | undefined;
  mainRemoteId: string | undefined;
};

/** Inputs of `resolveMainView` read from the route, the runtime and ShellStatus; shared by MainView and HD-03. */
export function useMainViewState(): MainViewState {
  const route = parseShellRoute(usePathname());
  const routeThreadId = route.kind === 'chat' ? route.threadId : undefined;
  const mainRemoteId = useAuiState((s) => selectMainItem(s)?.remoteId);
  const switchError = useAuiState((s) => s.threads.switchError);
  const historyStatus = useShellStatus((s) =>
    mainRemoteId === undefined ? undefined : s.history[mainRemoteId],
  );

  return {
    view: resolveMainView({
      routeThreadId,
      mainRemoteId,
      switchError,
      historyStatus,
    }),
    routeThreadId,
    mainRemoteId,
  };
}

/**
 * The open conversation's store, the same one its runtime reads; none on `/` before the first message. The list
 * item it lifts on activity is the one it was created with. Shared by the feed and the diagram panel.
 */
export function useConversationFeed(): FeedStore | null {
  const { mainRemoteId } = useMainViewState();
  const { feeds } = useShellServices();
  const mainItemId = useAuiState((s) => s.threadListItem.id);
  return useMemo(
    () =>
      mainRemoteId === undefined
        ? null
        : feeds.forThread(mainRemoteId, mainItemId),
    [feeds, mainRemoteId, mainItemId],
  );
}
