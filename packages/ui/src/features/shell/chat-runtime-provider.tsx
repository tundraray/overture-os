'use client';

import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Suggestions,
  useAuiState,
  useRemoteThreadListRuntime,
} from '@assistant-ui/react';
import type { LiveStore, LiveTarget } from '@overture-os/client';
import { parseShellRoute } from '@overture-os/client';
import { useAppPath, useAppPlatform } from '../../app-platform';
import { useThreadFeedRuntime } from '../chat/feed/use-feed-runtime';
import type { ShellServices } from '../../lib/shell/shell-services';
import { selectMainItem } from '../../lib/shell/main-thread';
import { syncUrlWithThread } from './url-sync';
import { welcomeSuggestions } from './welcome-suggestions';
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
  const { logger } = platform;
  const route = parseShellRoute(useAppPath());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const t = useTranslations('chat');
  // TH-03 starter suggestions feed `ThreadPrimitive.Suggestions` through the provider's root scope.
  const config = useMemo(
    () =>
      AuiConfig({
        ...services.auiConfig,
        suggestions: Suggestions(welcomeSuggestions(t)),
      }),
    [services, t],
  );

  // Runs inside assistant-ui tap resources, once per hosted thread.
  const runtimeHook = useCallback(
    function useShellThreadRuntime() {
      return useThreadFeedRuntime(services, logger);
    },
    [services, logger],
  );

  const runtime = useRemoteThreadListRuntime({
    adapter: services.listAdapter,
    threadId,
    runtimeHook,
    // The URL mirrors the thread only on conversation paths: the archive keeps its own path.
    onThreadIdChange: (remoteId) => syncUrlWithThread({ remoteId, platform }),
  });

  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      <ShellActionsProvider services={services}>
        <LiveWatch live={services.live} />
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
