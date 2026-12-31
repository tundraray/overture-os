'use client';

import { useRef, type ReactNode, type RefObject } from 'react';
import { useTranslations } from 'use-intl';

import type { Form, FormAnswers } from '@overture-os/contracts';

import { ErrorLine, QuestionFlow, type FlowStep } from '../elements';
import { cn, useHeightFollow } from '../lib';

import { isStepAnswered, type FieldDraft, type FormDraft } from './form-draft';
import { FieldsStepBody } from './form-fields';
import { ChoiceStepBody, ReviewStepBody, StepHeading } from './form-steps';
import type { FormSteps } from './use-form-steps';

/** An agent's question, or a server's request in the middle of its tool's call (question-card.md, Variants & Sizes). */
export type FormKind = 'question' | 'elicitation';

const yesOrNo = (value: boolean) => (value ? 'yes' : 'no');

function stepState(
  index: number,
  { current, reached }: FormSteps,
  answered: boolean,
): FlowStep['state'] {
  if (index === current) return 'current';
  if (index > reached) return 'future';

  return answered ? 'answered' : 'unanswered';
}

/** The step chips over the steps: each step's label, its state and its spoken name. */
function useFlowSteps(
  form: Form,
  steps: FormSteps,
  answers: FormAnswers,
): FlowStep[] {
  const t = useTranslations('agents.question');
  const { current, reached, reviewIndex, total } = steps;
  return [
    ...form.steps.map((formStep) => ({
      label: formStep.header,
      answered: isStepAnswered(formStep, answers),
    })),
    ...(reviewIndex === null ? [] : [{ label: t('review'), answered: false }]),
  ].map(({ label, answered }, index) => ({
    label,
    name: t('stepName', {
      label,
      number: index + 1,
      total,
      answered:
        index === reviewIndex || index === current || index > reached
          ? 'other'
          : yesOrNo(answered),
    }),
    state: stepState(index, steps, answered),
  }));
}

/**
 * The body of a form card, in the stack and in the bottom sheet alike: the pinned line, the intro, the step chips, the
 * shown step — its height following the step over 200 ms — then the outro and the send error.
 */
export function FormBody({
  form,
  kind,
  steps,
  draft,
  answers,
  errors,
  busy,
  failed,
  pinned,
  intro,
  outro,
  stepHeaded,
  fieldsClassName,
  bodyRef,
  onDraftChange,
  onFieldChange,
  onFieldBlur,
}: {
  form: Form;
  kind: FormKind;
  steps: FormSteps;
  draft: FormDraft;
  answers: FormAnswers;
  /** The errors under the shown step's fields, by id. */
  errors: Readonly<Record<string, string>>;
  busy: boolean;
  /** The last send failed. */
  failed: boolean;
  /** The line that stays as the body scrolls (part 4): the server's address. */
  pinned: ReactNode;
  intro: ReactNode;
  outro: ReactNode;
  /** The step shows its heading: false where the sheet's title already names it. */
  stepHeaded: boolean;
  fieldsClassName?: string;
  bodyRef: RefObject<HTMLDivElement | null>;
  onDraftChange: (change: (was: FormDraft) => FormDraft) => void;
  onFieldChange: (id: string, value: FieldDraft) => void;
  onFieldBlur: (id: string) => void;
}) {
  const t = useTranslations('agents.question');
  const flow = useFlowSteps(form, steps, answers);
  const heightRef = useRef<HTMLDivElement | null>(null);
  useHeightFollow(heightRef, steps.current, 'content');
  const { current, direction, isReview, step, place, refusal } = steps;
  return (
    <>
      {/* The stack's tint hides what passes under the pinned line. */}
      {pinned !== null && (
        <div className="bg-approval-subtle sticky top-0 z-10">{pinned}</div>
      )}
      {intro}
      {steps.reviewIndex !== null && (
        <QuestionFlow
          steps={flow}
          current={current}
          listLabel={t('steps')}
          onOpen={(index) => steps.goTo(index)}
        />
      )}
      <div
        ref={heightRef}
        className="transition-[height] duration-(--duration-normal) ease-out"
      >
        <div
          key={current}
          ref={bodyRef}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) steps.settled();
          }}
          className={cn(
            'flex min-w-0 flex-col gap-3 max-[30rem]:gap-2',
            direction !== null && 'animate-step-in',
            direction === 'forward' && '[--step-from:0.75rem]',
            direction === 'back' && '[--step-from:-0.75rem]',
          )}
        >
          {isReview && (
            <ReviewStepBody
              form={form}
              place={{ number: current + 1, total: steps.total }}
              answers={answers}
              disabled={busy}
              onEdit={(index) => steps.goTo(index, { toReview: true })}
            />
          )}
          {step?.kind === 'choice' && (
            <ChoiceStepBody
              step={step}
              headed={stepHeaded}
              place={stepHeaded ? place : null}
              draft={draft.choices[step.id]}
              disabled={busy}
              onChange={(choice) =>
                onDraftChange((was) => ({
                  ...was,
                  choices: { ...was.choices, [step.id]: choice },
                }))
              }
              onPick={steps.picked}
            />
          )}
          {step?.kind === 'fields' && (
            <>
              {kind === 'question' && stepHeaded && (
                <StepHeading text={step.title} place={place} />
              )}
              <FieldsStepBody
                step={step}
                draft={draft}
                errors={errors}
                disabled={busy}
                onChange={onFieldChange}
                onBlur={onFieldBlur}
                className={fieldsClassName}
              />
            </>
          )}
        </div>
      </div>
      {outro}
      {failed && refusal !== 'fields' && (
        <ErrorLine>
          {refusal === 'other' ? t('notAccepted') : t('sendFailed')}
        </ErrorLine>
      )}
    </>
  );
}
