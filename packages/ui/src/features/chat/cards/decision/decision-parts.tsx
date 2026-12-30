'use client';

import { useMessages, useTranslations } from 'use-intl';

import type { Confirmation, DecisionRequest } from '@overture-os/contracts';

import { ApprovalButton } from '../../../../approval-card';
import { ErrorLine, type useDecisionSend } from '../../../../card-parts';
import { toolCallLabels } from '../../../../tool-labels';

export const APPROVE: DecisionRequest = { approve: true };
export const REJECT: DecisionRequest = { approve: false };

/** The words of the call the card asks about: the tool's title and the labels of its arguments. */
export function useCallLabels({
  tool,
  server,
  toolTitle,
  argLabels,
}: Confirmation) {
  const { tools } = useMessages();
  return toolCallLabels(tools, {
    tool,
    server,
    toolTitle: server === null ? undefined : toolTitle,
    argLabels,
  });
}

/** The line after a decision that was not sent. */
export function SendFailed() {
  const t = useTranslations('agents.decision');
  return <ErrorLine>{t('sendFailed')}</ErrorLine>;
}

/** The row of answers of a card that is approved or rejected as it stands. */
export function ApproveReject({
  approveLabel,
  approveVariant = 'default',
  send: { pressed, busy, decide },
}: {
  approveLabel: string;
  approveVariant?: 'default' | 'destructive';
  send: Pick<
    ReturnType<typeof useDecisionSend<'approve' | 'reject', DecisionRequest>>,
    'pressed' | 'busy' | 'decide'
  >;
}) {
  const t = useTranslations('agents.decision');
  return (
    <>
      <ApprovalButton
        label={approveLabel}
        variant={approveVariant}
        pressed={pressed === 'approve'}
        busy={busy}
        onClick={() => void decide('approve', APPROVE)}
      />
      <ApprovalButton
        label={t('reject')}
        variant="outline"
        pressed={pressed === 'reject'}
        busy={busy}
        onClick={() => void decide('reject', REJECT)}
      />
    </>
  );
}
