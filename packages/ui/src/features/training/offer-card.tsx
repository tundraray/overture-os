'use client';

import { useTranslations } from 'use-intl';

import { recordPath } from '@overture-os/client';
import {
  TrainerOfferCardSchema,
  type DecisionRequest,
} from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { ApprovalButton } from '../../approval-card';
import {
  ErrorLine,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../card-parts';
import { RecordLabel } from '../library/record-label';

type Pressed = 'take' | 'create';

/**
 * "There is a similar agent" (CT-07, MC-15) in the waiting stack: the card of a `trainer.offer` decision — a library
 * agent the trainer found for the task and why it fits. "Take this agent" accepts it, "Create a new one" refuses it.
 */
export function OfferCard({ confirmation, onDecide }: WaitingCardProps) {
  const logger = useLogger();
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
          <RecordLabel variant="row" chip={agent} href={recordPath(agent.id)} />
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
