'use client';

import { useTranslations } from 'use-intl';

import type { DecisionRequest } from '@overture-os/contracts';

import {
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../../card-parts';
import { StepsBody, stepsOf } from '../../../../decision-call';
import { OriginLabel } from '../origin-label';

import { ActionCard } from './action-card';
import { ApproveReject, SendFailed, useCallLabels } from './decision-parts';

/** The order of steps the chat's agent proposes before it changes anything; unreadable steps are asked as an action. */
export function StepsCard(props: WaitingCardProps) {
  const { confirmation, byChat, onDecide } = props;
  const t = useTranslations('agents');
  const { title } = useCallLabels(confirmation);
  const send = useDecisionSend<'approve' | 'reject', DecisionRequest>(onDecide);
  const steps = stepsOf(confirmation);
  if (steps === null) return <ActionCard {...props} />;

  return (
    <WaitingCard
      label={t('decision.groupAction', { tool: title })}
      confirmation={confirmation}
      state="open"
      narrow="row"
      body={
        <>
          <OriginLabel confirmation={confirmation} byChat={byChat} />
          <StepsBody title={title} steps={steps} />
          {send.failed && <SendFailed />}
        </>
      }
      actions={
        <ApproveReject approveLabel={t('actionPlan.approve')} send={send} />
      }
    />
  );
}
