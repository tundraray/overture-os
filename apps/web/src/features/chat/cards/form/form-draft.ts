import {
  formFields,
  formViolations,
  isFormValueEmpty,
  stepFields,
  type ChoiceStep,
  type Form,
  type FormAnswers,
  type FormField,
  type FormStep,
  type FormValue,
  type FormViolation,
} from '@overture-os/contracts';

/**
 * What the user marked on a `choice` step: the chosen labels, whether "Other" is chosen, and the text of its field —
 * kept while "Other" is not chosen, but then not sent (question-card.md, «"Другое" не выбрано»).
 */
export type ChoiceDraft = {
  readonly selected: readonly string[];
  readonly otherChosen: boolean;
  readonly otherText: string;
};

/**
 * What a field holds while the card waits: the text of `text`, `multiline`, `date` and `number` (a number is typed,
 * so it stays text until it is sent), the chosen labels of `select`, the mark of `checkbox`.
 */
export type FieldDraft = string | boolean | readonly string[];

/** Everything the card holds before it sends: a `choice` step's marks and a field's value, by id. */
export type FormDraft = {
  readonly choices: Readonly<Record<string, ChoiceDraft>>;
  readonly fields: Readonly<Record<string, FieldDraft>>;
};

export const EMPTY_CHOICE: ChoiceDraft = {
  selected: [],
  otherChosen: false,
  otherText: '',
};

/** A field's draft before the user touches it: its default as a value, not a placeholder (question-card.md, part 12). */
function initialField(field: FormField): FieldDraft {
  switch (field.kind) {
    case 'text':
    case 'multiline':
    case 'date':
      return field.default ?? '';
    case 'number':
      return field.default === undefined ? '' : String(field.default);
    case 'select':
      return field.default ?? [];
    case 'checkbox':
      return field.default ?? false;
  }
}

/** The first draft of a form: only the defaults are marked (question-card.md, States «Ждёт»). */
export function initialDraft(form: Form): FormDraft {
  return {
    choices: {},
    fields: Object.fromEntries(
      formFields(form).map((field) => [field.id, initialField(field)]),
    ),
  };
}

/** The number a typed text holds, a comma read as the decimal point; null — the text is not a number. */
export function typedNumber(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function fieldValue(
  field: FormField,
  draft: FieldDraft | undefined,
): FormValue {
  if (draft === undefined) return null;
  if (field.kind === 'number' && typeof draft === 'string')
    // Text that is not a number goes as it is and fails the check.
    return draft.trim() === '' ? null : (typedNumber(draft) ?? draft);
  if (typeof draft === 'string' || typeof draft === 'boolean') return draft;
  return [...draft];
}

/** The chosen labels of a step in the options' order; on a one-answer step "Other" replaces the option. */
function choiceValue(step: ChoiceStep, draft: ChoiceDraft): string[] {
  if (!step.multiSelect && otherText(draft) !== null) return [];
  return step.options
    .map((option) => option.label)
    .filter((label) => draft.selected.includes(label));
}

/** The own answer under "Other", or null when it is not chosen or empty. */
function otherText(draft: ChoiceDraft): string | null {
  return draft.otherChosen && draft.otherText.trim() !== ''
    ? draft.otherText
    : null;
}

/**
 * The «Ответы формы» of a draft (chat-forms KD-1): a value by id for each answered step and field, the text under
 * "Other" by the id of its step. Steps and fields without an answer are absent.
 */
export function formAnswers(form: Form, draft: FormDraft): FormAnswers {
  const values: Record<string, FormValue> = {};
  const other: Record<string, string> = {};
  for (const step of form.steps) {
    if (step.kind !== 'choice') continue;
    const choice = draft.choices[step.id] ?? EMPTY_CHOICE;
    const labels = choiceValue(step, choice);
    if (labels.length > 0) values[step.id] = labels;
    const own = otherText(choice);
    if (own !== null) other[step.id] = own;
  }
  for (const field of formFields(form)) {
    const value = fieldValue(field, draft.fields[field.id]);
    if (!isFormValueEmpty(value)) values[field.id] = value;
  }
  return { values, other };
}

/** The ids a step answers for: its own on a `choice` step, its fields' otherwise. */
export function stepIds(step: FormStep): string[] {
  return step.kind === 'choice'
    ? [step.id]
    : stepFields(step).map(({ id }) => id);
}

/** The step has an answer: an option, an own text or a non-empty field. */
export function isStepAnswered(step: FormStep, answers: FormAnswers): boolean {
  return stepIds(step).some(
    (id) => id in answers.values || id in answers.other,
  );
}

/** A violation of the shared check with the index of the step it belongs to. */
export type StepViolation = FormViolation & { readonly step: number };

/** The violations of the whole form (KD-2), each with the index of the step it belongs to, in the steps' order. */
export function draftViolations(
  form: Form,
  answers: FormAnswers,
): StepViolation[] {
  const stepOf = new Map(
    form.steps.flatMap((step, index) =>
      stepIds(step).map((id) => [id, index] as const),
    ),
  );
  return formViolations(form, answers)
    .flatMap((violation) => {
      const step = stepOf.get(violation.id);
      return step === undefined ? [] : [{ ...violation, step }];
    })
    .sort((a, b) => a.step - b.step);
}
