'use client';

import { LoaderCircleIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  McpConnectCardSchema,
  type DecisionRequest,
} from '@overture-os/contracts';

import { ApprovalButton } from './approval-card';
import { buttonVariants } from './button';
import {
  ErrorLine,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from './card-parts';
import { StatusGlyph } from './status-glyph';
import { TokenField } from './token-field';
import { cn } from './utils';

type Pressed = 'connect' | 'notNow';
/** An OAuth sign-in from the card or from "My access": a page that takes the tab, or a sign-in beside the app that can be cancelled. */
export type McpSignIn =
  | { href: string; failed: boolean; onSignIn?: () => void }
  | {
      begin: () => Promise<void>;
      pending: boolean;
      failed: boolean;
      cancel: () => void;
    };
/**
 * CC-01 (personal-token KD-3, KD-4): the card of an `agents.connect` decision in the waiting stack. A personal-token
 * server takes the token in the card's field: it lives only in the field's state and leaves it the moment «Connect» is
 * pressed, whatever the outcome (KD-14), and goes only in the decision's body. A personal-OAuth server signs in in
 * the same tab and comes back here. «Not now» declines. The card leaves the stack once the server is connected
 * by any way — the server closes the decision.
 */
export function ConnectCardView({
  confirmation,
  origin,
  onConnected,
  oauth,
  onDecide,
}: WaitingCardProps & {
  origin?: ReactNode;
  onConnected: (server: string) => void;
  oauth: McpSignIn;
}) {
  const t = useTranslations('agents.connect');
  const cancelText = useTranslations('common');
  const tAgents = useTranslations('agents');
  const tAccount = useTranslations('account.connections');
  const id = useId();
  const content = McpConnectCardSchema.safeParse(confirmation.content);

  const [token, setToken] = useState('');
  const [sent, setSent] = useState<Pressed | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const { pressed, busy, failed, decide } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);

  if (!content.success) return null;
  const { server, url, mode } = content.data;
  const empty = token === '';
  const pendingOAuth = 'pending' in oauth ? oauth.pending : signingIn;
  const locked = busy || pendingOAuth;
  const reasonId = `${id}-reason`;

  const send = async (which: Pressed, value?: string): Promise<void> => {
    setSent(which);

    const taken = await decide(
      which,
      value === undefined
        ? { approve: false }
        : { approve: true, token: value },
    );
    if (taken && which === 'connect') {
      onConnected(server);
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
        : mode === 'oauth' && oauth.failed && !locked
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
          {origin}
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
          ) : 'begin' in oauth ? (
            <ApprovalButton
              variant="default"
              label={t(pendingOAuth ? 'signingIn' : 'signIn', { server })}
              pressed={pendingOAuth}
              busy={locked}
              onClick={() => void oauth.begin()}
            />
          ) : (
            <a
              href={oauth.href}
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

                oauth.onSignIn?.();
                setSigningIn(true);
              }}
            >
              {signingIn && <StatusGlyph Icon={LoaderCircleIcon} spinning />}
              {signingIn ? t('signingIn', { server }) : t('signIn', { server })}
            </a>
          )}
          {'cancel' in oauth && pendingOAuth && (
            <ApprovalButton
              label={cancelText('cancel')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={oauth.cancel}
            />
          )}
          <ApprovalButton
            label={t('notNow')}
            variant="outline"
            pressed={pressed === 'notNow'}
            busy={'begin' in oauth ? busy : locked}
            onClick={() => {
              if ('cancel' in oauth) oauth.cancel();
              void send('notNow');
            }}
          />
        </>
      }
    />
  );
}
