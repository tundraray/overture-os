'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  FORM_OTHER_MAX_LENGTH,
  type ChoiceStep,
  type Form,
  type FormAnswers,
} from '@overture-os/contracts';
import { OptionList } from '@/components/assistant-ui/elements/option-list';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useAnswerRows } from './answer-text';
import { EMPTY_CHOICE, type ChoiceDraft } from './form-draft';
import { FIELD_SURFACE } from './form-fields';

/** The step's heading (part 7): Reading 16 / 26, 600 — the question goes on in the agent's voice of the feed. */
const STEP_HEADING = 'text-foreground text-reading font-semibold break-words';

/** The shown step's place in a form of several steps, «Review» counted. */
export type StepPlace = { number: number; total: number };

/** Room at the heading's end for the counter, so the heading wraps before it. */
export const COUNTER_ROOM = 'max-[30rem]:pe-12';

/**
 * Below 480 px, where the step chips are gone: «{N} / {M}» at the end of the heading's first line, read as «Step N of
 * M» (question-card.md, «Ширина < 480 px» and Accessibility). It stands in the heading's positioned box, which leaves
 * it `COUNTER_ROOM`.
 */
export function StepCounter({ place }: { place: StepPlace }) {
  const t = useTranslations('agents.question');
  return (
    <span className="text-muted-foreground absolute end-0 top-0 hidden h-6.5 items-center text-caption tabular-nums max-[30rem]:flex">
      <span aria-hidden>
        {place.number} / {place.total}
      </span>
      <span className="sr-only">
        {t('stepCounter', { number: place.number, total: place.total })}
      </span>
    </span>
  );
}

/** The heading of a step of fields or of «Review» with its counter. */
export function StepHeading({
  text,
  place,
}: {
  text: string;
  place: StepPlace | null;
}) {
  return (
    <div className="relative">
      <p className={cn(STEP_HEADING, place !== null && COUNTER_ROOM)}>{text}</p>
      {place !== null && <StepCounter place={place} />}
    </div>
  );
}

/** The step's description, when the agent gave one (part 8). */
function StepDescription({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground text-body break-words">{children}</p>
  );
}

/** The mark of a step with several answers (part 8): «several allowed», «choose {N}», «{N} to {M}», «up to {M}». */
function useSelectionMark(): (step: ChoiceStep) => string | null {
  const t = useTranslations('agents.question');
  return ({ multiSelect, minSelected, maxSelected }) => {
    if (!multiSelect) return null;
    if (minSelected !== undefined && minSelected === maxSelected)
      return t('chooseExactly', { count: minSelected });
    if (minSelected !== undefined && maxSelected !== undefined)
      return t('chooseRange', { min: minSelected, max: maxSelected });
    if (maxSelected !== undefined) return t('chooseUpTo', { max: maxSelected });
    return t('multiSelect');
  };
}

/**
 * A step with options (question-card.md, variant «Вопрос»): a `fieldset` whose legend is the question, its description
 * and mark, the options and "Other" (parts 7–10). Typing into "Other" marks it; on a one-answer step it drops the
 * chosen option, and choosing an option keeps the typed text without sending it.
 */
export function ChoiceStepBody({
  step,
  headed,
  place,
  draft,
  disabled,
  onChange,
  onPick,
}: {
  step: ChoiceStep;
  /** The question shows as the heading; when the sheet's title already names it, only the legend keeps it. */
  headed: boolean;
  /** The counter at the heading's end; null without a shown heading or in a form of one step. */
  place: StepPlace | null;
  draft: ChoiceDraft | undefined;
  disabled: boolean;
  onChange: (draft: ChoiceDraft) => void;
  /** An option of a one-answer step was picked. */
  onPick: () => void;
}) {
  const t = useTranslations('agents.question');
  const mark = useSelectionMark()(step);
  const choice = draft ?? EMPTY_CHOICE;
  const otherRef = useRef<HTMLTextAreaElement | null>(null);
  /** «Other» was just chosen: its field takes the focus once it shows, which below 480 px is after this render. */
  const focusOther = useRef(false);
  const single = !step.multiSelect;

  useEffect(() => {
    if (!focusOther.current) return;
    focusOther.current = false;
    otherRef.current?.focus();
  });

  const chooseOther = (chosen: boolean): void => {
    onChange({
      ...choice,
      otherChosen: chosen,
      selected: chosen && single ? [] : choice.selected,
    });
    focusOther.current = chosen;
  };

  return (
    <fieldset
      disabled={disabled}
      className="relative flex min-w-0 flex-col gap-3 max-[30rem]:gap-2"
    >
      <legend className="contents">
        <span
          className={
            headed
              ? cn(STEP_HEADING, place !== null && COUNTER_ROOM)
              : 'sr-only'
          }
        >
          {step.question}
        </span>
      </legend>
      {place !== null && <StepCounter place={place} />}
      {(step.description !== undefined || mark !== null) && (
        <div className="-mt-2 flex flex-col gap-0.5 max-[30rem]:-mt-1">
          {step.description !== undefined && (
            <StepDescription>{step.description}</StepDescription>
          )}
          {mark !== null && (
            <p className="text-muted-foreground text-caption">{mark}</p>
          )}
        </div>
      )}
      <OptionList
        options={step.options}
        multiple={step.multiSelect}
        maxSelected={step.maxSelected}
        selected={choice.selected}
        disabled={disabled}
        onSelectedChange={(selected) => {
          onChange({
            ...choice,
            selected,
            otherChosen: single ? false : choice.otherChosen,
          });
          if (single) onPick();
        }}
        other={
          step.allowOther
            ? {
                label: t('other'),
                chosen: choice.otherChosen,
                filled: choice.otherText !== '',
                onChosenChange: chooseOther,
                field: (
                  <Textarea
                    ref={otherRef}
                    data-other-field
                    rows={1}
                    value={choice.otherText}
                    maxLength={FORM_OTHER_MAX_LENGTH}
                    disabled={disabled}
                    placeholder={t('otherPlaceholder')}
                    aria-label={t('otherLabel', { step: step.header })}
                    onChange={(event) =>
                      onChange({
                        otherText: event.target.value,
                        otherChosen: true,
                        selected: single ? [] : choice.selected,
                      })
                    }
                    className={cn(
                      FIELD_SURFACE,
                      'min-h-9 py-1.5',
                      !choice.otherChosen && 'text-muted-foreground',
                    )}
                  />
                ),
              }
            : undefined
        }
      />
    </fieldset>
  );
}

/** A multiline answer shows its first line with an ellipsis (part 16). */
const firstLine = (text: string): string => {
  const [line = '', ...rest] = text.split('\n');
  return rest.length > 0 ? `${line}…` : line;
};

/**
 * The step «Review» (question-card.md, part 16): a row per step with options and per field of a fields step, in the
 * steps' order — the label in a 136 px column, the answer or «— no answer, the agent will decide», and «Edit», which
 * leads to that step.
 */
export function ReviewStepBody({
  form,
  place,
  answers,
  disabled,
  onEdit,
}: {
  form: Form;
  place: StepPlace;
  answers: FormAnswers;
  disabled: boolean;
  onEdit: (step: number) => void;
}) {
  const t = useTranslations('agents.question');
  const answerRows = useAnswerRows();
  const rows = answerRows(form, answers, 'header');
  return (
    <div className="flex flex-col gap-3 max-[30rem]:gap-2">
      <StepHeading text={t('reviewHeading')} place={place} />
      <dl className="flex flex-col gap-1">
        {rows.map((row, index) => (
          <div key={index} className="flex min-w-0 items-center gap-3">
            <dt className="text-muted-foreground w-34 shrink-0 truncate text-ui">
              {row.label}
            </dt>
            <dd
              className={cn(
                'min-w-0 flex-1 truncate text-ui',
                row.answer === null
                  ? 'text-muted-foreground'
                  : 'text-foreground',
              )}
            >
              {row.answer === null
                ? t('reviewNoAnswer')
                : firstLine(row.answer)}
            </dd>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={t('editNamed', { label: row.label })}
              onClick={() => onEdit(row.step)}
            >
              {t('edit')}
            </Button>
          </div>
        ))}
      </dl>
    </div>
  );
}
