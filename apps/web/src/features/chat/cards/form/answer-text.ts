'use client';

import { useFormatter, useTranslations } from 'next-intl';
import type {
  ChoiceStep,
  Form,
  FormAnswers,
  FormField,
} from '@overture-os/contracts';
import type { Formatter } from '@/i18n/formats';

/**
 * A form date by the language's rules, the month a word (foundations.md, Language & Formats): «15 дек. 2026 г.», with
 * time «15 дек. 2026 г., 14:30». The value names a wall-clock day, so it is read and printed in UTC.
 */
export function formatFormDate(
  format: Formatter,
  value: string,
  withTime: boolean,
): string {
  const at = new Date(withTime ? `${value}:00Z` : `${value}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return value;
  return withTime
    ? format.dateTime(at, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'UTC',
      })
    : format.dateTime(at, 'dayOtherYear', { timeZone: 'UTC' });
}

/** A step with options or a field, with the index of its step. */
type AnswerPart = { part: ChoiceStep | FormField; step: number };

/** What a form asks, in its order: each step with options and each field of a fields step, with its step's index. */
function answerParts(form: Form): AnswerPart[] {
  return form.steps.flatMap((step, index): AnswerPart[] =>
    step.kind === 'choice'
      ? [{ part: step, step: index }]
      : step.sections.flatMap((section) =>
          section.fields.map((field) => ({ part: field, step: index })),
        ),
  );
}

/**
 * The answer of a step with options or of a field as the review and the receipt show it (question-card.md, «Квитанция
 * в ленте», «Ответы»): chosen labels joined by commas, «Own answer: {text}», a number with its unit, a date by the
 * language's rules, a checkbox «yes» or «no»; null — no answer.
 */
function useAnswerText(): (
  part: ChoiceStep | FormField,
  answers: FormAnswers,
) => string | null {
  const t = useTranslations('agents.question');
  const format = useFormatter();
  return (part, answers) => {
    const value = answers.values[part.id];
    if (part.kind === 'choice') {
      const own = answers.other[part.id];
      const texts = [
        ...(Array.isArray(value) ? value : []),
        ...(own === undefined ? [] : [t('ownAnswer', { text: own })]),
      ];
      return texts.length === 0 ? null : texts.join(', ');
    }
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return t(value ? 'yes' : 'no');
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'number') {
      const number = format.number(value);
      return part.kind === 'number' && part.unit !== undefined
        ? `${number} ${part.unit}`
        : number;
    }
    if (part.kind === 'date')
      return formatFormDate(format, value, part.withTime);
    return value;
  };
}

/** A row of the review or the receipt: what it answers, its answer (null — none) and the index of its step. */
type AnswerRow = { label: string; answer: string | null; step: number };

/**
 * The rows of a form's answers in the steps' order, a row per step with options and per field. `choiceLabel` — what
 * names a step with options: its short `header` (the review) or its full `question` (the receipt).
 */
export function useAnswerRows(): (
  form: Form,
  answers: FormAnswers,
  choiceLabel: 'header' | 'question',
) => AnswerRow[] {
  const answerText = useAnswerText();
  return (form, answers, choiceLabel) =>
    answerParts(form).map(({ part, step }) => ({
      label: part.kind === 'choice' ? part[choiceLabel] : part.label,
      answer: answerText(part, answers),
      step,
    }));
}
