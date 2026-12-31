'use client';

import { useTranslations } from 'use-intl';

import { recordCardOf } from '@overture-os/client';
import type { DecisionRequest } from '@overture-os/contracts';

import {
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../../card-parts';
import { StateBadge } from '../../../../state-badge';

import { ActionCard } from './action-card';
import { ApproveReject, SendFailed, useCallLabels } from './decision-parts';
import { RecordDecisionBody } from './record-decision-body';

const APPROVE_LABEL = {
  create: 'createButton',
  edit: 'saveButton',
  delete: 'deleteButton',
} as const;

/** The creation, change or deletion of a library record; a record that cannot be read is asked as an action. */
export function RecordCard(props: WaitingCardProps) {
  const { confirmation, onDecide } = props;
  const t = useTranslations('agents.recordCard');
  const tDecision = useTranslations('agents.decision');
  const { title } = useCallLabels(confirmation);
  const send = useDecisionSend<'approve' | 'reject', DecisionRequest>(onDecide);
  const record = recordCardOf(confirmation);
  if (record === null) return <ActionCard {...props} />;

  const { action, kind, previous, system } = record;

  const heading =
    action === 'create'
      ? t('create', { kind })
      : t(action, { name: previous?.name ?? title });

  return (
    <WaitingCard
      label={tDecision('groupAction', { tool: heading })}
      confirmation={confirmation}
      state="open"
      narrow="column"
      body={
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-heading font-semibold break-words">
              {heading}
            </h3>
            {/* A record every user will see says so before the approval. */}
            {system && <StateBadge variant="source">{t('system')}</StateBadge>}
          </div>
          <RecordDecisionBody card={record} />
          {send.failed && <SendFailed />}
        </>
      }
      actions={
        <ApproveReject
          approveLabel={t(APPROVE_LABEL[action])}
          approveVariant={action === 'delete' ? 'destructive' : 'default'}
          send={send}
        />
      }
    />
  );
}
