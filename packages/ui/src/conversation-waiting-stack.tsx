'use client';
import { useTranslations } from 'use-intl';
import {
  TRAINER_PLAN_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  type TrainerOfferCard,
  AGENTS_TOOL_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_ACTION_PLAN_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  type Confirmation,
  type DecisionRequest,
  type LibraryRecordCard,
} from '@overture-os/contracts';
import {
  useImperativeHandle,
  useEffect,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { InstructionsCard } from './instructions-card';
import { TrainerPlanCard } from './trainer-plan-card';
import { OfferCard } from './trainer-offer-card';
import { BriefLearningNote } from './brief-learning-note';
import { RecordDecisionBody } from './record-decision-body';
import { QuestionCard, ElicitationCard } from './question-card';
import { DecisionCard } from './decision-card';
import { ErrorLine, WaitingCard, type WaitingCardProps } from './card-parts';
import { openDecisions } from './waiting-title';
import { useWaitingStack, WaitingStackView } from './waiting-stack';

export function ConversationWaitingStack({
  decisions,
  rootAgentId,
  area,
  onDecide,
  readBriefLearning,
  renderConnect,
  revealRef,
  readRecordNames,
  trainingCapUsd,
  renderOfferedRecord,
  logger,
}: {
  logger: Pick<Console, 'info' | 'error'>;
  renderConnect: (props: WaitingCardProps) => ReactNode;
  trainingCapUsd: number | null;
  renderOfferedRecord: (agent: TrainerOfferCard['agent']) => ReactNode;
  revealRef?: RefObject<{ reveal: (id: string) => void } | null>;
  readRecordNames: () => Promise<Record<string, string>>;
  readBriefLearning: (name: string) => Promise<boolean>;
  decisions: readonly Confirmation[];
  rootAgentId: string;
  area: RefObject<HTMLElement | null>;
  onDecide: (id: string, answer: DecisionRequest) => Promise<void>;
}) {
  const t = useTranslations('chat');
  const stack = useWaitingStack(openDecisions(decisions), area);
  useImperativeHandle(revealRef, () => ({ reveal: stack.reveal }), [
    stack.reveal,
  ]);
  return (
    <WaitingStackView
      stack={stack}
      rootAgentId={rootAgentId}
      renderCard={(confirmation, byChat) => {
        const props = {
          confirmation,
          byChat,
          onDecide: (answer: DecisionRequest) =>
            onDecide(confirmation.decisionId, answer),
        };
        switch (confirmation.kind) {
          case AGENTS_CONNECT_CONFIRMATION:
            return renderConnect(props);
          case IDENTITY_INSTRUCTIONS_CONFIRMATION:
            return <InstructionsCard {...props} logger={logger} />;
          case TRAINER_PLAN_CONFIRMATION:
            return (
              <TrainerPlanCard
                {...props}
                capUsd={trainingCapUsd}
                logger={logger}
              />
            );
          case TRAINER_OFFER_CONFIRMATION:
            return (
              <OfferCard
                {...props}
                renderAgent={renderOfferedRecord}
                logger={logger}
              />
            );
          case AGENTS_TOOL_CONFIRMATION:
          case AGENTS_BRIEF_CONFIRMATION:
          case AGENTS_ACTION_PLAN_CONFIRMATION:
          case LIBRARY_RECORD_CONFIRMATION:
            return (
              <DecisionCard
                {...props}
                learningNote={(name) => (
                  <LibraryCardDetail
                    key={name}
                    subject={name}
                    read={readBriefLearning}
                  >
                    {(learns) => learns && <BriefLearningNote />}
                  </LibraryCardDetail>
                )}
                renderRecord={(card) => (
                  <ConversationRecordBody
                    card={card}
                    readRecordNames={readRecordNames}
                  />
                )}
              />
            );
          case AGENTS_QUESTION_CONFIRMATION:
            return <QuestionCard {...props} />;
          case AGENTS_ELICITATION_CONFIRMATION:
            return <ElicitationCard {...props} />;
          default:
            return (
              <WaitingCard
                confirmation={confirmation}
                label={t('confirmInWeb')}
                state="open"
                narrow="row"
                body={<p>{t('confirmInWeb')}</p>}
                actions={null}
              />
            );
        }
      }}
    />
  );
}

function ConversationRecordBody({
  card,
  readRecordNames,
}: {
  card: LibraryRecordCard;
  readRecordNames: () => Promise<Record<string, string>>;
}) {
  const hasReferences =
    card.action !== 'delete' &&
    card.kind === 'agent' &&
    ((card.next?.content.agents.length ?? 0) > 0 ||
      (card.previous?.content.agents.length ?? 0) > 0);
  if (!hasReferences) return <RecordDecisionBody card={card} />;
  return (
    <LibraryCardDetail subject={card.recordId} read={readRecordNames}>
      {(names) => (
        <RecordDecisionBody
          card={card}
          recordLabel={(id) => {
            const name = names?.[id];
            return name === undefined ? undefined : { name };
          }}
        />
      )}
    </LibraryCardDetail>
  );
}

function LibraryCardDetail<T>({
  subject,
  read,
  children,
}: {
  subject: string;
  read: (subject: string) => Promise<T>;
  children: (data: T | undefined) => ReactNode;
}) {
  const t = useTranslations('common.instructionField');
  const [detail, setDetail] = useState<{ data?: T; failed?: boolean }>({});
  useEffect(() => {
    let current = true;
    void read(subject).then(
      (data) => {
        if (current) setDetail({ data });
      },
      () => {
        if (current) setDetail({ failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [subject, read]);
  return (
    <>
      {children(detail.data)}
      {detail.failed && <ErrorLine>{t('loadFailed')}</ErrorLine>}
    </>
  );
}
