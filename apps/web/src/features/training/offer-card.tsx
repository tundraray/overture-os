'use client';

import { ApprovalButton } from '@/components/assistant-ui/elements/approval-card';
import { useTranslations } from 'next-intl';
import {
  TrainerOfferCardSchema,
  type DecisionRequest,
} from '@overture-os/contracts';
import {
  ErrorLine,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import { RecordLabel } from '@/features/library/record-label';
import { recordPath } from '@/lib/shell-route';
import { logger } from '@/lib/logger';

type Pressed = 'take' | 'create';

/**
 * "There is a similar agent" (CT-07, MC-15) in the waiting stack: the card of a `trainer.offer` decision — a library
 * agent the trainer found for the task and why it fits. "Take this agent" accepts it, "Create a new one" refuses it.
 */
export function OfferCard({ confirmation, onDecide }: WaitingCardProps) {
  const t = useTranslations('chat.testRun.offer');
  const tAgents = useTranslations('agents');
  const content = TrainerOfferCardSchema.safeParse(confirmation.content);
  const { pressed, busy, failed, decide } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);

  if (!content.success) {
    logger.error('[web-feed] trainer offer card outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const { agent, why } = content.data;

  const send = (which: Pressed): void => {
    logger.info('[web-feed] trainer offer card decision', {
      decisionId: confirmation.decisionId,
      action: which,
    });
    void decide(which, { approve: which === 'take' });
  };

  const title = t('title');
  return (
    <WaitingCard
      label={tAgents('decision.groupAction', { tool: title })}
      confirmation={confirmation}
      state="open"
      narrow="column"
      body={
        <>
          <h3 className="text-heading font-semibold">{title}</h3>
          <RecordLabel
            chip={{ id: agent.id, kind: agent.kind, name: agent.name }}
            variant="row"
            href={recordPath(agent.id)}
          />
          <p className="text-foreground text-ui break-words whitespace-pre-wrap">
            {agent.description}
          </p>
          <p className="text-muted-foreground text-body break-words whitespace-pre-wrap">
            {why}
          </p>
          {failed && <ErrorLine>{tAgents('decision.sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        <>
          <ApprovalButton
            label={t('take')}
            variant="default"
            pressed={pressed === 'take'}
            busy={busy}
            onClick={() => send('take')}
          />
          <ApprovalButton
            label={t('create')}
            variant="outline"
            pressed={pressed === 'create'}
            busy={busy}
            onClick={() => send('create')}
          />
        </>
      }
    />
  );
}
