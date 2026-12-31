'use client';

import { useAuiState } from '@assistant-ui/react';
import { useMemo } from 'react';

import {
  historyStatusOf,
  isNewChatTarget,
  isProjectShown,
  isThreadTaken,
  NEW_THREAD_TARGET,
  newChatTargetOf,
  parseShellRoute,
  type FeedStore,
  type SeedTarget,
} from '@overture-os/client';

import { useAppPath } from '../../app-platform';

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

/**
 * Inputs of `resolveMainView` read from the route, the runtime and ShellStatus; shared by MainView and the header
 * title.
 */
export function useMainViewState(): MainViewState {
  const route = parseShellRoute(useAppPath());
  const routeThreadId = route.kind === 'chat' ? route.threadId : undefined;
  const mainRemoteId = useAuiState((s) => selectMainItem(s)?.remoteId);
  const switchError = useAuiState((s) => s.threads.switchError);

  const historyStatus = useShellStatus((s) =>
    mainRemoteId === undefined ? undefined : historyStatusOf(s, mainRemoteId),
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
 * Whether the conversation or the project of the address is shown: its panel, actions and commands exist only then.
 * `opening` — not confirmed yet, so nothing of it is named.
 */
export type PlaceView = 'shown' | 'opening' | 'closed';

export function usePlaceView(): PlaceView {
  const route = parseShellRoute(useAppPath());
  const { view } = useMainViewState();

  const projectShown = useShellStatus(
    (s) => route.kind !== 'project' || isProjectShown(s, route.projectId),
  );

  if (!projectShown) return 'closed';
  if (view.kind === 'switching') return 'opening';

  return view.kind === 'thread' && !view.deleted ? 'shown' : 'closed';
}

/** Whether the thread on screen is another new chat's by now, so nothing of `target` can be sent. */
export function useThreadTaken(target: SeedTarget | undefined): boolean {
  const itemId = useAuiState((s) => selectMainItem(s)?.id);
  return useShellStatus(
    (s) =>
      itemId !== undefined &&
      target !== undefined &&
      isNewChatTarget(target) &&
      isThreadTaken(s, itemId, target),
  );
}

/**
 * What the message field and the panel belong to: the conversation of the address, the one the page's first message has
 * just created, or the page's new chat.
 */
export function useChatPlace(): SeedTarget {
  const route = parseShellRoute(useAppPath());
  const { routeThreadId, mainRemoteId } = useMainViewState();
  const newChat = newChatTargetOf(route) ?? NEW_THREAD_TARGET;

  const startedHere = useShellStatus(
    (s) =>
      mainRemoteId !== undefined && s.startedFrom[mainRemoteId] === newChat,
  );

  if (routeThreadId !== undefined) return routeThreadId;

  return startedHere && mainRemoteId !== undefined ? mainRemoteId : newChat;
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
