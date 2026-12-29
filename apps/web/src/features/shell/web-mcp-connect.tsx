'use client';

import type { McpConnectTarget } from '@overture-os/client';
import type { McpSignIn } from '@overture-os/ui';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { takeDesktopConnect } from '@/features/account/desktop-connect';
import {
  takeConnectReturn,
  type ConnectReturn,
} from '@/features/account/connect-return';
import { logger } from '@/lib/logger';
import { mcpApi } from '@overture-os/client';

/** The server whose OAuth sign-in, started from its card, came back unfinished (CC-01, «Вход не завершён»). */
const ConnectReturnContext = createContext<string | null>(null);

/**
 * KD-4: the OAuth return into the conversation, taken off the address once. `connected` is the MC-8 notice — the
 * card has already left the stack; a failure is returned for the card of that server to show its error line.
 */
function useChatConnectReturn(): string | null {
  const t = useTranslations('account.connections');
  const [failed, setFailed] = useState<string | null>(null);
  // An effect event: a change of the interface language must not take the address again.
  const applyReturn = useEffectEvent((outcome: ConnectReturn) => {
    logger.info('chat: mcp connect returned', {
      kind: outcome.kind,
      server: outcome.server,
    });
    if (outcome.kind === 'connected')
      toast.success(t('connectedNotice', { server: outcome.server }));
    else setFailed(outcome.server);
  });
  useEffect(() => {
    const outcome = takeConnectReturn();
    if (outcome === null) return;
    const desktopReturn = takeDesktopConnect(window.location.pathname, outcome);
    if (desktopReturn) window.location.replace(desktopReturn);
    else {
      // The address is read and cleaned once after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      applyReturn(outcome);
    }
  }, []);
  return failed;
}

export function WebMcpReturnScope({ children }: { children: ReactNode }) {
  return (
    <ConnectReturnContext value={useChatConnectReturn()}>
      {children}
    </ConnectReturnContext>
  );
}

/** The sign-in takes this tab and comes back to the conversation with its outcome in the address. */
export function useWebMcpSignIn({
  server,
  decisionId,
}: McpConnectTarget): McpSignIn {
  return {
    href: mcpApi.connectUrl(server, decisionId),
    failed: useContext(ConnectReturnContext) === server,
    onSignIn: () =>
      logger.info('[web-feed] connect card sign-in', { decisionId, server }),
  };
}
