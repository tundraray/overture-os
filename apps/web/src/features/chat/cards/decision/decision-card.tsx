'use client';
import { DecisionCard as Card, type WaitingCardProps } from '@overture-os/ui';
import { OriginLabel } from '../origin-label';
import { BriefRecordLabel, SelfLearningNote } from './decision-brief';
import { RecordBody } from './decision-record';

export function DecisionCard(props: WaitingCardProps) {
  return (
    <Card
      {...props}
      origin={
        <OriginLabel confirmation={props.confirmation} byChat={props.byChat} />
      }
      renderRecord={(card) => <RecordBody card={card} />}
      briefLabel={(name) => <BriefRecordLabel deepAgentName={name} />}
      learningNote={(name) => <SelfLearningNote deepAgentName={name} />}
    />
  );
}
