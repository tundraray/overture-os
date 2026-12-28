import {
  createContext,
  useContext,
  useRef,
  useState,
  useEffect,
  useEffectEvent,
} from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import type { McpConnectTarget } from '@overture-os/client';
import { McpConnectCardSchema } from '@overture-os/contracts';
import { ConnectCardView, type WaitingCardProps } from '@overture-os/ui';
import { useToastScope } from './toast-scope';

/** A result can arrive after the card leaves the stack or another tab opens. */
export function useDesktopConnect(
  openThread: (threadId: string) => Promise<void>,
) {
  const [states, setStates] = useState<Record<string, 'pending' | 'failed'>>(
    {},
  );
  const pending = useRef(new Map<string, McpConnectTarget>());
  const t = useTranslations('agents.connect');
  const toasterId = useToastScope();
  const openCurrent = useRef(openThread);
  useEffect(() => {
    openCurrent.current = openThread;
  }, [openThread]);
  function clear(id: string) {
    setStates((all) => {
      const copy = { ...all };
      delete copy[id];
      return copy;
    });
  }
  function cancel(id: string) {
    if (pending.current.delete(id))
      void window.desktop.cancelMcpConnect(id).catch(() => undefined);
    clear(id);
  }
  const cancelAll = useEffectEvent(() => {
    for (const id of pending.current.keys()) cancel(id);
  });
  useEffect(() => () => cancelAll(), []);
  return {
    states,
    cancel,
    cancelThread(threadId: string) {
      for (const [id, target] of pending.current)
        if (target.threadId === threadId) cancel(id);
    },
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
      if (outcome === 'cancelled') {
        clear(id);
        return;
      }
      if (outcome === 'failed')
        setStates((all) => ({ ...all, [id]: 'failed' }));
      else {
        clear(id);
        toast.success(t('connected', { server: target.server }), { toasterId });
      }
      await openCurrent.current(target.threadId);
    },
  };
}

export const DesktopConnectContext = createContext<ReturnType<
  typeof useDesktopConnect
> | null>(null);

export function DesktopConnectCard({
  threadId,
  ...props
}: WaitingCardProps & { threadId: string }) {
  const connect = useContext(DesktopConnectContext);
  const toasterId = useToastScope();
  const t = useTranslations('agents.connect');
  const card = McpConnectCardSchema.safeParse(props.confirmation.content);
  if (!connect || !card.success) return null;
  const { server } = card.data;
  const decisionId = props.confirmation.decisionId;
  return (
    <ConnectCardView
      {...props}
      onConnected={() =>
        toast.success(t('connected', { server }), { toasterId })
      }
      oauth={{
        pending: connect.states[decisionId] === 'pending',
        failed: connect.states[decisionId] === 'failed',
        begin: () => connect.begin({ threadId, decisionId, server }),
        cancel: () => connect.cancel(decisionId),
      }}
    />
  );
}
