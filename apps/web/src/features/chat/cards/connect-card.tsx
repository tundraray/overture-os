'use client';
import { ConnectCardView, type WaitingCardProps } from '@overture-os/ui';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { McpConnectCardSchema } from '@overture-os/contracts';
import { OriginLabel } from './origin-label';
import { takeDesktopConnect } from '@/features/account/desktop-connect';
import {
  takeConnectReturn,
  type ConnectReturn,
} from '@/features/account/connect-return';
import { mcpApi } from '@/features/account/mcp-api';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';
/** The server whose OAuth sign-in, started from its card, came back unfinished (CC-01, «Вход не завершён»). */
const ConnectReturnContext = createContext<string | null>(null);
export const ConnectReturnProvider = ConnectReturnContext.Provider;

/**
 * KD-4: the OAuth return into the conversation, taken off the address once. `connected` is the MC-8 notice — the
 * card has already left the stack; a failure is returned for the card of that server to show its error line.
 */
export function useChatConnectReturn(): string | null {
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

export function ConnectCard(props: WaitingCardProps) {
  const failed = useContext(ConnectReturnContext);
  const t = useTranslations('agents.connect');
  const { mcpConnections } = useShellServices();
  const { confirmation, byChat } = props;
  const content = McpConnectCardSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.error('[web-feed] connect card outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const { server } = content.data;
  return (
    <ConnectCardView
      {...props}
      onDecide={(decision) => {
        logger.info('[web-feed] connect card decision', {
          decisionId: confirmation.decisionId,
          server,
          action: decision.approve ? 'connect' : 'notNow',
        });
        return props.onDecide(decision);
      }}
      origin={<OriginLabel confirmation={confirmation} byChat={byChat} />}
      onConnected={() => {
        toast.success(t('connected', { server }));
        mcpConnections.changed();
      }}
      oauth={{
        href: mcpApi.connectUrl(server, confirmation.decisionId),
        failed: failed === server,
        onSignIn: () =>
          logger.info('[web-feed] connect card sign-in', {
            decisionId: confirmation.decisionId,
            server,
          }),
      }}
    />
  );
}
