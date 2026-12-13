'use client';

import { ApprovalButton } from '@/components/assistant-ui/elements/approval-card';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from 'react';
import { useTranslations } from 'next-intl';
import { LoaderCircleIcon } from 'lucide-react';
import { toast } from 'sonner';
import {
  McpConnectCardSchema,
  type DecisionRequest,
} from '@overture-os/contracts';
import { StatusGlyph } from '@/components/agent-status';
import { TokenField } from '@/components/secret-field';
import { buttonVariants } from '@/components/ui/button';
import {
  ErrorLine,
  OriginLabel,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import {
  takeConnectReturn,
  type ConnectReturn,
} from '@/features/account/connect-return';
import { mcpApi } from '@/features/account/mcp-api';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';

type Pressed = 'connect' | 'notNow';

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
    // The address is the browser's, read once after mount and cleaned there: the read belongs to the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (outcome !== null) applyReturn(outcome);
  }, []);
  return failed;
}

/**
 * CC-01 (personal-token KD-3, KD-4): the card of an `agents.connect` decision in the waiting stack. A personal-token
 * server takes the token in the card's field: it lives only in the field's state and leaves it the moment «Connect» is
 * pressed, whatever the outcome (KD-14), and goes only in the decision's body. A personal-OAuth server signs in in
 * the same tab and comes back here. «Not now» declines. The card leaves the stack once the server is connected
 * by any way — the server closes the decision.
 */
export function ConnectCard({
  confirmation,
  byChat,
  onDecide,
}: WaitingCardProps) {
  const t = useTranslations('agents.connect');
  const tAgents = useTranslations('agents');
  const tAccount = useTranslations('account.connections');
  const id = useId();
  const content = McpConnectCardSchema.safeParse(confirmation.content);
  const returnFailed = useContext(ConnectReturnContext);
  const [token, setToken] = useState('');
  const [sent, setSent] = useState<Pressed | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const { pressed, busy, failed, decide } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);
  const { mcpConnections } = useShellServices();

  if (!content.success) {
    logger.error('[web-feed] connect card outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const { server, url, mode } = content.data;
  const empty = token === '';
  const locked = busy || signingIn;
  const reasonId = `${id}-reason`;

  const send = async (which: Pressed, value?: string): Promise<void> => {
    setSent(which);
    // The log names the card and the action, never the token (Security Considerations, 1).
    logger.info('[web-feed] connect card decision', {
      decisionId: confirmation.decisionId,
      server,
      action: which,
    });
    const taken = await decide(
      which,
      value === undefined
        ? { approve: false }
        : { approve: true, token: value },
    );
    if (taken && which === 'connect') {
      toast.success(t('connected', { server }));
      mcpConnections.changed();
    }
  };
  const connect = (): void => {
    if (locked || empty) return;
    const typed = token;
    setToken('');
    void send('connect', typed);
  };

  const errorLine =
    failed && sent === 'connect'
      ? t('failed', { server })
      : failed && sent === 'notNow'
        ? tAgents('decision.sendFailed')
        : mode === 'oauth' && returnFailed === server && !signingIn
          ? tAccount('connectFailed', { server })
          : null;

  return (
    <WaitingCard
      label={t('title', { server })}
      confirmation={confirmation}
      state="open"
      narrow="column"
      body={
        <>
          <OriginLabel confirmation={confirmation} byChat={byChat} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-ui font-medium break-words">{server}</span>
            <span className="text-muted-foreground font-mono text-caption break-all">
              {url}
            </span>
          </div>
          <p className="text-muted-foreground text-body">
            {mode === 'token'
              ? t('explainToken', { server })
              : t('explainOauth', { server })}
          </p>
          {mode === 'token' && (
            <TokenField
              id={`${id}-token`}
              label={t('tokenLabel')}
              name={t('tokenName', { server })}
              hint={t('tokenHint', { server })}
              placeholder={t('tokenPlaceholder')}
              value={token}
              onChange={setToken}
              disabled={busy}
              onEnter={connect}
            />
          )}
          {mode === 'token' && empty && !busy && (
            <p id={reasonId} className="sr-only">
              {t('unavailable')}
            </p>
          )}
          {errorLine !== null && <ErrorLine>{errorLine}</ErrorLine>}
        </>
      }
      actions={
        <>
          {mode === 'token' ? (
            <ApprovalButton
              label={pressed === 'connect' ? t('connecting') : t('connect')}
              variant="default"
              pressed={pressed === 'connect'}
              busy={locked}
              unavailable={empty}
              describedBy={empty && !busy ? reasonId : undefined}
              onClick={connect}
            />
          ) : (
            <a
              href={mcpApi.connectUrl(server, confirmation.decisionId)}
              aria-disabled={locked || undefined}
              className={cn(
                buttonVariants({ variant: 'default', size: 'sm' }),
                'aria-disabled:pointer-events-none aria-disabled:opacity-50',
              )}
              onClick={(event) => {
                if (locked) {
                  event.preventDefault();
                  return;
                }
                logger.info('[web-feed] connect card sign-in', {
                  decisionId: confirmation.decisionId,
                  server,
                });
                setSigningIn(true);
              }}
            >
              {signingIn && <StatusGlyph Icon={LoaderCircleIcon} spinning />}
              {signingIn ? t('signingIn', { server }) : t('signIn', { server })}
            </a>
          )}
          <ApprovalButton
            label={t('notNow')}
            variant="outline"
            pressed={pressed === 'notNow'}
            busy={locked}
            onClick={() => void send('notNow')}
          />
        </>
      }
    />
  );
}
