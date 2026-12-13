'use client';

import { useEffect, useRef } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { AgentStatus } from '@/components/agent-status';
import { ApprovalButton } from '@/components/assistant-ui/elements/approval-card';
import { ErrorLine, useDecisionSend } from '@/features/chat/cards/card-parts';
import { RecordSource } from '@/features/library/record-label';
import { formatListTime } from '@/i18n/formats';
import { useShellServices } from '@/lib/shell/shell-services';
import type { AppRecord } from './app-read';
import type { PendingSend } from './send-gate';

/** Below 768 px the buttons stand in a full-width column, 40 px high. */
const NARROW_BUTTON = 'max-md:h-10';

/**
 * The send card of a colleague's app (decision-card.md, «Отправка из приложения»): the app asks to send a message to
 * the conversation, and the viewer reads the whole message and the context it adds before anything goes. It takes the
 * focus and is announced by its group name when it appears; its body scrolls and its row of answers stays in view.
 */
export function AppSendCard({
  record,
  pending,
  onConfirm,
  onDecline,
}: {
  record: AppRecord;
  pending: PendingSend;
  /** Sends the message; rejects when the conversation did not take it. */
  onConfirm: () => Promise<void>;
  onDecline: () => void;
}) {
  const t = useTranslations('apps');
  const tAgents = useTranslations('agents.decision');
  const format = useFormatter();
  const { announcer } = useShellServices();
  const { pressed, busy, failed, decide } = useDecisionSend<
    'confirm',
    undefined
  >(onConfirm);
  const cardRef = useRef<HTMLDivElement>(null);
  const { message, context } = pending.message;
  const name = record.name;

  useEffect(() => {
    cardRef.current?.focus();
    announcer.getState().announce('apps.sendCard.group', { name });
  }, [announcer, name]);

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label={t('sendCard.group', { name })}
      tabIndex={-1}
      className="bg-approval-subtle border-approval-border flex max-h-[60dvh] min-w-0 flex-col rounded-lg border px-3 outline-none"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 pt-3">
        <AgentStatus variant="label" status="awaiting_confirmation" />
        <time
          dateTime={pending.at}
          className="text-muted-foreground shrink-0 text-caption tabular-nums"
        >
          {formatListTime(format, pending.at)}
        </time>
      </div>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto py-2 text-ui">
        <div className="flex min-w-0 flex-col">
          <p className="text-foreground break-words">
            {t('sendCard.source', { name })}
          </p>
          <RecordSource summary={record} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 max-md:grid-cols-1">
          <dt className="text-muted-foreground pt-0.5 text-caption font-medium">
            {t('sendCard.message')}
          </dt>
          <dd className="text-foreground break-words whitespace-pre-wrap max-md:mb-1">
            {message}
          </dd>
          {context !== null && (
            <>
              <dt className="text-muted-foreground pt-0.5 text-caption font-medium">
                {t('sendCard.context')}
              </dt>
              <dd className="bg-muted text-foreground rounded-md px-2 py-1 font-mono text-caption break-words whitespace-pre-wrap">
                {context}
              </dd>
            </>
          )}
        </dl>
        {failed && <ErrorLine>{t('control.toChatFailed')}</ErrorLine>}
      </div>
      <div className="border-approval-border flex shrink-0 flex-wrap items-center gap-2 border-t py-2 max-md:flex-col max-md:items-stretch">
        <ApprovalButton
          label={tAgents('approve')}
          variant="default"
          pressed={pressed === 'confirm'}
          busy={busy}
          onClick={() => void decide('confirm', undefined)}
          className={NARROW_BUTTON}
        />
        <ApprovalButton
          label={tAgents('reject')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={onDecline}
          className={NARROW_BUTTON}
        />
      </div>
    </div>
  );
}
