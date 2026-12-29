import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { pathOf, threadPath, type McpConnectTarget } from '@overture-os/client';
import type { McpSignIn } from '@overture-os/ui';
import type { WindowTabs } from './window-tabs';

/** The sign-ins to MCP servers that run in the browser: a result can arrive when another conversation is on view. */
export function useMcpConnections(
  tabs: WindowTabs,
  openPath: (path: string) => void,
) {
  const [states, setStates] = useState<Record<string, 'pending' | 'failed'>>(
    {},
  );
  const pending = useRef(new Map<string, McpConnectTarget>());
  const t = useTranslations('agents.connect');

  function clear(id: string) {
    setStates((all) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)),
    );
  }
  function cancel(id: string) {
    if (pending.current.delete(id))
      void window.desktop.cancelMcpConnect(id).catch(() => undefined);
    clear(id);
  }
  const cancelOf = useEffectEvent((isLeft: (path: string) => boolean) => {
    for (const [id, { threadId }] of pending.current)
      if (isLeft(threadPath(threadId))) cancel(id);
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
    states,
    cancel,
    async begin(target: McpConnectTarget) {
      const id = target.decisionId;
      if (pending.current.has(id)) return;
      pending.current.set(id, target);
      setStates((all) => ({ ...all, [id]: 'pending' }));
      let outcome: 'connected' | 'failed' | 'cancelled';
      try {
        outcome = await window.desktop.beginMcpConnect(target);
      } catch {
        outcome = 'failed';
      }
      if (pending.current.get(id) !== target) return;
      pending.current.delete(id);
      if (outcome === 'failed')
        setStates((all) => ({ ...all, [id]: 'failed' }));
      else clear(id);
      if (outcome === 'cancelled') return;
      if (outcome === 'connected')
        toast.success(t('connected', { server: target.server }));
      openPath(threadPath(target.threadId));
    },
  };
}

export const McpConnectionsContext = createContext<ReturnType<
  typeof useMcpConnections
> | null>(null);

/** The sign-in runs in the system browser while the card waits. */
export function useDesktopMcpSignIn(target: McpConnectTarget): McpSignIn {
  const connections = useContext(McpConnectionsContext);
  if (connections === null)
    throw new Error('A sign-in to an MCP server needs the app platform.');
  const { decisionId } = target;
  return {
    pending: connections.states[decisionId] === 'pending',
    failed: connections.states[decisionId] === 'failed',
    begin: () => connections.begin(target),
    cancel: () => connections.cancel(decisionId),
  };
}
