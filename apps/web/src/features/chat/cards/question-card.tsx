'use client';
import {
  QuestionCard as Question,
  type WaitingCardProps,
} from '@overture-os/ui';
import { OriginLabel } from './origin-label';

export function QuestionCard(props: WaitingCardProps) {
  return (
    <Question
      {...props}
      origin={
        <OriginLabel confirmation={props.confirmation} byChat={props.byChat} />
      }
    />
  );
}
