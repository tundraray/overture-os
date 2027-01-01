'use client';

import { CircleCheckIcon, CircleHelpIcon, CircleXIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { CriterionAnswer } from '@overture-os/contracts';

import { cn } from '../../lib';

import { TEXT } from './styles';
import {
  criterionAnswer,
  type CheckTask,
  type TaskSide,
} from './training-items';

const ANSWER_LOOK = {
  met: { Icon: CircleCheckIcon, tone: 'text-success' },
  not_met: { Icon: CircleXIcon, tone: 'text-destructive' },
  unverifiable: { Icon: CircleHelpIcon, tone: 'text-muted-foreground' },
} as const satisfies Record<CriterionAnswer, object>;

/** A line led by the icon of an answer; its words carry the answer. */
export function AnswerLine({
  answer,
  children,
}: {
  answer: CriterionAnswer;
  children: string;
}) {
  const { Icon, tone } = ANSWER_LOOK[answer];
  return (
    <p className={cn(TEXT, 'flex items-start gap-1')}>
      <Icon aria-hidden className={cn('mt-0.5 size-3.5 shrink-0', tone)} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** One criterion of a task: its text, then the answer of each version, with the reason of one not met. */
export function CriterionAnswers({
  task,
  index,
  sides,
}: {
  task: CheckTask;
  index: number;
  sides: readonly TaskSide[];
}) {
  const t = useTranslations('library.check');
  return (
    <div className="flex flex-col gap-0.5">
      <p className={TEXT}>{task.criteria[index]}</p>
      {sides.map(({ version, assessment }) => {
        const given = criterionAnswer(assessment, index);
        if (given === null) return null;

        const answer = t(`answer.${given.answer}`);
        return (
          <AnswerLine key={version} answer={given.answer}>
            {t('sideText', {
              version,
              text:
                given.answer === 'met' || given.reason === null
                  ? answer
                  : `${answer} — ${given.reason}`,
            })}
          </AnswerLine>
        );
      })}
    </div>
  );
}

/** The critical errors the assessments name, each under its version. */
export function CriticalErrors({
  label,
  sides,
}: {
  label: string;
  sides: readonly TaskSide[];
}) {
  const t = useTranslations('library.check');
  return sides.flatMap(({ version, assessment }) =>
    assessment?.kind === 'assessed'
      ? assessment.critical.map((text, index) => (
          <div key={`${version}:${index}`} className="flex flex-col gap-0.5">
            <AnswerLine answer="not_met">{label}</AnswerLine>
            <p className={TEXT}>{t('sideText', { version, text })}</p>
          </div>
        ))
      : [],
  );
}
