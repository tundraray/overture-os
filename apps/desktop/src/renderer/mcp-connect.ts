import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  mcpConnectKey,
  pathOf,
  type McpConnectionsStore,
  type McpConnectTarget,
} from '@overture-os/client';
import { connectionPath, threadPath } from '@overture-os/contracts';
import type { McpSignIn } from '@overture-os/ui';

import type { WindowTabs } from './window-tabs';

/**
 * The sign-ins to MCP servers that run in the browser: a result can arrive when another screen is on view. The cards'
 * states live here by their decisions, those of "My access" in the store of the connections.
 */
export function useMcpConnections({
  tabs,
  store,
  openPath,
}: {
  tabs: WindowTabs;
  store: McpConnectionsStore;
  openPath: (path: string) => void;
}) {
  const [cards, setCards] = useState<Record<string, 'pending' | 'failed'>>({});
  const signIns = useStore(store, (state) => state.signIns);
  const pending = useRef(new Map<string, McpConnectTarget>());
  const t = useTranslations('agents.connect');

  function start(target: McpConnectTarget) {
    if (target.from === 'account') store.signInStarted(target.server);
    else setCards((all) => ({ ...all, [target.decisionId]: 'pending' }));
  }

  function end(
    target: McpConnectTarget,
    outcome: 'connected' | 'failed' | 'cancelled',
  ) {
    if (target.from === 'account') {
      store.signInEnded(target.server, outcome);
      return;
    }

    setCards(({ [target.decisionId]: _ended, ...others }) =>
      outcome === 'failed'
        ? { ...others, [target.decisionId]: outcome }
        : others,
    );

    if (outcome === 'connected') store.connectedByCard(target.server);
  }

  function cancel(target: McpConnectTarget) {
    if (!pending.current.delete(mcpConnectKey(target))) return;

    void window.desktop.cancelMcpConnect(target).catch(() => undefined);
    end(target, 'cancelled');
  }

  const cancelOf = useEffectEvent((isLeft: (path: string) => boolean) => {
    for (const target of pending.current.values()) {
      if (target.from === 'card' && isLeft(threadPath(target.threadId))) {
        cancel(target);
      }
    }
  });

  useEffect(() => () => cancelOf(() => true), []);

  // A conversation closed with its tab waits for no sign-in.
  useEffect(
    () =>
      tabs.subscribe((now, before) => {
        const has = (state: typeof now, path: string) =>
          state.tabs.some(({ address }) => pathOf(address) === path);

        cancelOf((path) => has(before, path) && !has(now, path));
      }),
    [tabs],
  );

  return {
    stateOf: (target: McpConnectTarget) =>
      target.from === 'account'
        ? signIns[target.server]
        : cards[target.decisionId],
    cancel,
    async begin(target: McpConnectTarget) {
      const key = mcpConnectKey(target);
      if (pending.current.has(key)) return;

      pending.current.set(key, target);
      start(target);
      let outcome: 'connected' | 'failed' | 'cancelled';

      try {
        outcome = await window.desktop.beginMcpConnect(target);
      } catch {
        outcome = 'failed';
      }

      if (pending.current.get(key) !== target) return;

      pending.current.delete(key);
      end(target, outcome);
      if (outcome === 'cancelled') return;
      if (target.from === 'account') {
        openPath(connectionPath(target.server));
        return;
      }
      if (outcome === 'connected') {
        toast.success(t('connected', { server: target.server }));
      }

      openPath(threadPath(target.threadId));
    },
  };
}

export const McpConnectionsContext = createContext<ReturnType<
  typeof useMcpConnections
> | null>(null);

/** The sign-in runs in the system browser while the card or the row waits. */
export function useDesktopMcpSignIn(target: McpConnectTarget): McpSignIn {
  const connections = useContext(McpConnectionsContext);
  if (connections === null) {
    throw new Error('A sign-in to an MCP server needs the app platform.');
  }

  const state = connections.stateOf(target);
  return {
    pending: state === 'pending',
    failed: state === 'failed',
    begin: () => connections.begin(target),
    cancel: () => connections.cancel(target),
  };
}
