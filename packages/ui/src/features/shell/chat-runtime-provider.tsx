'use client';

import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Suggestions,
  useAui,
  useAuiState,
  useRemoteThreadListRuntime,
} from '@assistant-ui/react';
import type { LiveStore, LiveTarget } from '@overture-os/client';
import {
  NEW_THREAD_TARGET,
  newChatTargetOf,
  parseShellRoute,
} from '@overture-os/client';
import { useAppPath, useAppPlatform } from '../../app-platform';
import { useThreadFeedRuntime } from '../chat/feed/use-feed-runtime';
import {
  useShellServices,
  type ShellServices,
} from '../../lib/shell/shell-services';
import { mainItemOf, selectMainItem } from '../../lib/shell/main-thread';
import { syncUrlWithThread } from './url-sync';
import {
  assistantSuggestions,
  welcomeSuggestions,
} from './welcome-suggestions';
import { ShellActionsProvider } from './shell-actions-provider';

type ChatRuntimeProviderProps = {
  services: ShellServices;
  children: ReactNode;
};

/** The only place the assistant-ui runtime and the live stream are created; the open thread is controlled by the URL. */
export function ChatRuntimeProvider({
  services,
  children,
}: ChatRuntimeProviderProps) {
  const platform = useAppPlatform();
  const { logger, cliOnComputer } = platform;
  const route = parseShellRoute(useAppPath());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const t = useTranslations('chat');
  const onAssistant = useStore(
    services.currentUser,
    ({ user }) => user !== null && user.assistant.threadId === threadId,
  );
  // TH-03 starter suggestions feed `ThreadPrimitive.Suggestions` through the provider's root scope.
  const config = useMemo(
    () =>
      AuiConfig({
        ...services.auiConfig,
        suggestions: Suggestions(
          onAssistant ? assistantSuggestions(t) : welcomeSuggestions(t),
        ),
      }),
    [services, t, onAssistant],
  );

  // Runs inside assistant-ui tap resources, once per hosted thread.
  const runtimeHook = useCallback(
    function useShellThreadRuntime() {
      return useThreadFeedRuntime(services, logger, cliOnComputer);
    },
    [services, logger, cliOnComputer],
  );

  const runtime = useRemoteThreadListRuntime({
    adapter: services.listAdapter,
    threadId,
    runtimeHook,
    onThreadIdChange: (remoteId) =>
      syncUrlWithThread({ remoteId, platform, status: services.status }),
  });

  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      <ShellActionsProvider services={services}>
        <LiveWatch live={services.live} />
        <NewChatWatch />
        {children}
      </ShellActionsProvider>
    </AssistantRuntimeProvider>
  );
}

/**
 * The stream follows the screen (design-web.md, KD-2): `thread:<id>` once `/chat/<id>` has its item
 * open, no target on any other screen. While the URL thread
 * is still opening the current stream stays, except on the first mount, which opens the stream at once.
 * `watch` closes the previous source before opening the next one (Invariant 1).
 */
function useLiveWatch(live: LiveStore): void {
  const route = parseShellRoute(useAppPath());
  const mainRemoteId = useAuiState((s) => selectMainItem(s)?.remoteId);
  const target = ((): LiveTarget | null | undefined => {
    if (route.kind !== 'chat' || route.threadId === undefined) return null;
    return mainRemoteId === route.threadId
      ? `thread:${route.threadId}`
      : undefined;
  })();
  const started = useRef(false);

  // Declared before the watch effect: a remount (StrictMode) closes the stream, then opens it again.
  useEffect(
    () => () => {
      started.current = false;
      live.dispose();
    },
    [live],
  );

  useEffect(() => {
    if (target === undefined && started.current) return;
    started.current = true;
    void live.watch(target ?? null);
  }, [live, target]);
}

function LiveWatch({ live }: { live: LiveStore }) {
  useLiveWatch(live);
  return null;
}

/**
 * Tells the runtime which new chat the page starts. Every new chat's page shares the runtime's one empty thread. Once
 * the first message of another page has its conversation, this page gets an empty thread of its own; for a page opened
 * from a conversation the runtime does so itself.
 */
function NewChatWatch() {
  const aui = useAui();
  const route = parseShellRoute(useAppPath());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const target = newChatTargetOf(route);
  const { listAdapter, status } = useShellServices();
  const mainRemoteId = useAuiState((s) => selectMainItem(s)?.remoteId);
  const leftThreadId = useRef(threadId);
  useEffect(() => {
    listAdapter.setNewChat(target ?? NEW_THREAD_TARGET);
  }, [listAdapter, target]);
  useEffect(() => {
    const fromThread = leftThreadId.current !== undefined;
    leftThreadId.current = threadId;
    if (fromThread || target === undefined) return;
    const main = mainItemOf(aui.threads.getState());
    // The switch cannot be taken back, so it waits for the conversation: the user may return to the page it opens on.
    if (main === undefined || mainRemoteId === undefined) return;
    if (status.getState().creatingFrom[main.id] !== target)
      aui.threads.switchToNewThread();
  }, [aui, status, target, threadId, mainRemoteId]);
  return null;
}
