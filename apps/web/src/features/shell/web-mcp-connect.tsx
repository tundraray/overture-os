'use client';

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import {
  mcpConnectReturnOf,
  mcpConnectUrl,
  type McpConnectReturn,
  type McpConnectTarget,
} from '@overture-os/client';
import type { McpSignIn, ShellServices } from '@overture-os/ui';

import {
  dropConnectReturn,
  takeConnectReturn,
} from '@/features/account/connect-return';
import {
  desktopReturnAddress,
  takeDesktopConnect,
} from '@/features/account/desktop-connect';
import { logger } from '@/lib/logger';

/**
 * A sign-in that Desktop started in this tab ends in Desktop, not on the page it returned to. A layout effect takes the
 * outcome off the address before the page's own effects read it; what is not for Desktop, "My access" shows itself.
 */
export function useDesktopConnectReturn(
  mcpConnections: ShellServices['mcpConnections'],
): void {
  useLayoutEffect(() => {
    const { pathname, search } = window.location;
    const outcome = mcpConnectReturnOf(new URLSearchParams(search));
    if (outcome === null) return;
    const request = takeDesktopConnect(pathname, outcome);
    if (request === null) return;
    dropConnectReturn();
    void desktopReturnAddress(request, outcome.kind).then((address) => {
      if (address === null) {
        mcpConnections.signInEnded(request.server, outcome.kind);
        return;
      }
      logger.info('mcp connect returned to desktop', outcome);
      window.location.replace(address);
    });
  }, [mcpConnections]);
}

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
  const applyReturn = useEffectEvent((outcome: McpConnectReturn) => {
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
    // The address is read and cleaned once after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (outcome !== null) applyReturn(outcome);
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

/** The sign-in takes this tab and comes back to the conversation or "My access" with its outcome in the address. */
export function useWebMcpSignIn(target: McpConnectTarget): McpSignIn {
  const { server } = target;
  return {
    href: mcpConnectUrl(
      server,
      target.from === 'card' ? target.decisionId : undefined,
    ),
    failed: useContext(ConnectReturnContext) === server,
    onSignIn: () => logger.info('mcp sign-in started', target),
  };
}
