import { z } from 'zod';

/**
 * A form (Contract Definitions «Форма», «Ответы формы»): the arguments of `ask_user` and
 * the content of an `agents.question` card. A form is one to four steps; a step is a question with options
 * (`choice`) or a group of fields in sections (`fields`). Answers are values by the id of a step or a field, and one
 * check (`formViolations`) serves the web and the server.
 */

const FORM_TITLE_MAX_LENGTH = 80;
const FORM_STEPS_MAX = 4;
export const FORM_FIELDS_MAX = 12;
const FORM_ID_MAX_LENGTH = 64;
const FORM_STEP_HEADER_MAX_LENGTH = 16;
const FORM_QUESTION_MAX_LENGTH = 500;
const FORM_DESCRIPTION_MAX_LENGTH = 300;
const FORM_CHOICE_OPTIONS_MIN = 2;
const FORM_CHOICE_OPTIONS_MAX = 6;
const FORM_OPTION_LABEL_MAX_LENGTH = 80;
export const FORM_FIELDS_TITLE_MAX_LENGTH = 120;
const FORM_SECTIONS_MAX = 3;
const FORM_SECTION_TITLE_MAX_LENGTH = 40;
export const FORM_FIELD_LABEL_MAX_LENGTH = 60;
export const FORM_FIELD_HINT_MAX_LENGTH = 200;
export const FORM_TEXT_MAX_LENGTH = 2000;
export const FORM_MULTILINE_MAX_LENGTH = 4000;
const FORM_UNIT_MAX_LENGTH = 8;
const FORM_SELECT_OPTIONS_MIN = 2;
export const FORM_SELECT_OPTIONS_MAX = 50;
export const FORM_OTHER_MAX_LENGTH = 2000;

const FormIdSchema = z
  .string()
  .min(1)
  .max(FORM_ID_MAX_LENGTH)
  // Drafts and answers are objects by id, where such a name is found without being set.
  .refine((id) => !(id in Object.prototype), 'reserved name, take another id')
  .describe('Unique within the whole form');

const HeaderSchema = z
  .string()
  .min(1)
  .max(FORM_STEP_HEADER_MAX_LENGTH)
  .describe('A one- or two-word label of the step');

const DescriptionSchema = z.string().min(1).max(FORM_DESCRIPTION_MAX_LENGTH);
const SelectedCountSchema = z.number().int().min(1);

/** A date `YYYY-MM-DD`; with time `YYYY-MM-DDTHH:mm`. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ChoiceStepSchema = z.strictObject({
  kind: z.literal('choice'),
  id: FormIdSchema,
  header: HeaderSchema,
  question: z
    .string()
    .min(1)
    .max(FORM_QUESTION_MAX_LENGTH)
    .describe('The question, one clear sentence'),
  description: DescriptionSchema.optional(),
  options: z
    .array(
      z.strictObject({
        label: z
          .string()
          .min(1)
          .max(FORM_OPTION_LABEL_MAX_LENGTH)
          .describe('A short answer the user picks'),
        description: DescriptionSchema.optional().describe(
          'What this answer means or leads to',
        ),
      }),
    )
    .min(FORM_CHOICE_OPTIONS_MIN)
    .max(FORM_CHOICE_OPTIONS_MAX),
  multiSelect: z
    .boolean()
    .default(false)
    .describe('Whether the user may pick several options'),
  minSelected: SelectedCountSchema.optional(),
  maxSelected: SelectedCountSchema.optional(),
  allowOther: z
    .boolean()
    .default(true)
    .describe('Whether the user may write his own answer under "Other"'),
});

/** What a text field holds (a form's and the app's `TextField`). */
export const FormTextFormatSchema = z.enum(['plain', 'email', 'url']);

/**
 * What bounds a field's settings: an `ask_user` form caps every text and list and gives defaults; an app's input
 * field takes the same settings without limits or defaults.
 */
export interface FieldBounds<
  Required extends z.ZodType,
  Flag extends z.ZodType,
  Format extends z.ZodType,
> {
  readonly hint: z.ZodOptional<z.ZodString>;
  readonly required: Required;
  /** A yes/no setting that is off unless set. */
  readonly flag: Flag;
  readonly format: Format;
  /** A text field's `minLength` and `maxLength`. */
  readonly length: z.ZodOptional<z.ZodNumber>;
  readonly unit: z.ZodOptional<z.ZodString>;
  readonly options: z.ZodArray<z.ZodString>;
  /** A select's `minSelected` and `maxSelected`. */
  readonly selected: z.ZodOptional<z.ZodNumber>;
}

/**
 * The settings of each field kind after its label, in their order: one shape for the form's fields and the app's
 * input fields.
 */
export function fieldSettings<
  Required extends z.ZodType,
  Flag extends z.ZodType,
  Format extends z.ZodType,
>(b: FieldBounds<Required, Flag, Format>) {
  const base = { hint: b.hint, required: b.required };

  const dateBound = z
    .string()
    .optional()
    .describe('YYYY-MM-DD, or YYYY-MM-DDTHH:mm with time');

  return {
    base,
    text: {
      ...base,
      format: b.format,
      minLength: b.length,
      maxLength: b.length,
    },
    number: {
      ...base,
      integer: b.flag,
      min: z.number().optional(),
      max: z.number().optional(),
      unit: b.unit,
    },
    date: { ...base, withTime: b.flag, min: dateBound, max: dateBound },
    select: {
      ...base,
      options: b.options,
      multi: b.flag,
      minSelected: b.selected,
      maxSelected: b.selected,
    },
  };
}

const settings = fieldSettings({
  hint: z.string().min(1).max(FORM_FIELD_HINT_MAX_LENGTH).optional(),
  required: z.boolean().default(true),
  flag: z.boolean().default(false),
  format: FormTextFormatSchema.default('plain'),
  length: z.number().int().min(1).max(FORM_TEXT_MAX_LENGTH).optional(),
  unit: z.string().min(1).max(FORM_UNIT_MAX_LENGTH).optional(),
  options: z
    .array(z.string().min(1).max(FORM_OPTION_LABEL_MAX_LENGTH))
    .min(FORM_SELECT_OPTIONS_MIN)
    .max(FORM_SELECT_OPTIONS_MAX),
  selected: SelectedCountSchema.optional(),
});

const FieldHead = {
  id: FormIdSchema,
  label: z.string().min(1).max(FORM_FIELD_LABEL_MAX_LENGTH),
};

const FieldSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('text'),
    ...FieldHead,
    ...settings.text,
    default: z.string().max(FORM_TEXT_MAX_LENGTH).optional(),
  }),
  z.strictObject({
    kind: z.literal('multiline'),
    ...FieldHead,
    ...settings.base,
    maxLength: z
      .number()
      .int()
      .min(1)
      .max(FORM_MULTILINE_MAX_LENGTH)
      .optional(),
    default: z.string().max(FORM_MULTILINE_MAX_LENGTH).optional(),
  }),
  z.strictObject({
    kind: z.literal('number'),
    ...FieldHead,
    ...settings.number,
    default: z.number().optional(),
  }),
  z.strictObject({
    kind: z.literal('date'),
    ...FieldHead,
    ...settings.date,
    default: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('select'),
    ...FieldHead,
    ...settings.select,
    default: z.array(z.string().min(1)).optional(),
  }),
  z.strictObject({
    kind: z.literal('checkbox'),
    ...FieldHead,
    ...settings.base,
    default: z.boolean().optional(),
  }),
]);

export type FormField = z.infer<typeof FieldSchema>;

const FieldsStepSchema = z.strictObject({
  kind: z.literal('fields'),
  id: FormIdSchema,
  header: HeaderSchema,
  title: z.string().min(1).max(FORM_FIELDS_TITLE_MAX_LENGTH),
  sections: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(FORM_SECTION_TITLE_MAX_LENGTH).optional(),
        fields: z.array(FieldSchema).min(1),
      }),
    )
    .min(1)
    .max(FORM_SECTIONS_MAX),
});

const FormStepSchema = z.discriminatedUnion('kind', [
  ChoiceStepSchema,
  FieldsStepSchema,
]);

export type FormStep = z.infer<typeof FormStepSchema>;
export type ChoiceStep = z.infer<typeof ChoiceStepSchema>;
export type FieldsStep = z.infer<typeof FieldsStepSchema>;

/** The fields of a `fields` step in their order: each field of each section. */
export function stepFields(step: Pick<FieldsStep, 'sections'>): FormField[] {
  return step.sections.flatMap((section) => section.fields);
}

/** The fields of a form in their order: each field of each `fields` step. */
export function formFields(form: Pick<Form, 'steps'>): FormField[] {
  return form.steps.flatMap((step) =>
    step.kind === 'fields' ? stepFields(step) : [],
  );
}

/** A value of the form: a step's or a field's answer; `null` — no answer. */
const FormValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
]);

export type FormValue = z.infer<typeof FormValueSchema>;

/**
 * Answers of a form (`answers` of a decision and `resolution.answers`): `values` by the id of a step or a field —
 * the chosen labels of `choice` and `select`, a string of `text`, `multiline` and `date`, a number, a boolean of a
 * checkbox; absent or `null` — no answer. `other` — the text under "Other" by the id of a `choice` step.
 */
export const FormAnswersSchema = z.strictObject({
  values: z.record(z.string(), FormValueSchema),
  other: z.record(z.string(), z.string().min(1).max(FORM_OTHER_MAX_LENGTH)),
});
export type FormAnswers = z.infer<typeof FormAnswersSchema>;

/** The closed set of what a check finds wrong with an answer. */
const FormViolationKindSchema = z.enum([
  'unknown_id',
  'wrong_type',
  'required',
  'out_of_range',
  'not_integer',
  'bad_format',
  'unknown_option',
  'selection_count',
  'multiple_not_allowed',
]);

export type FormViolationKind = z.infer<typeof FormViolationKindSchema>;

/** One violation: the id of the step or field it belongs to, and its kind. */
export const FormViolationSchema = z.strictObject({
  id: z.string(),
  kind: FormViolationKindSchema,
});
export type FormViolation = z.infer<typeof FormViolationSchema>;

/** No answer: absent, `null`, an empty string or an empty list. */
export function isFormValueEmpty(
  value: FormValue | undefined,
): value is null | undefined | '' | [] {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function validDate(value: string, withTime: boolean): boolean {
  if (!(withTime ? DATE_TIME_PATTERN : DATE_PATTERN).test(value)) return false;

  const date = new Date(withTime ? `${value}:00Z` : `${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(withTime ? value : value.slice(0, 10))
  );
}

function validUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** What is wrong with a list of chosen labels, or `null`: labels of the list, each once, as many as allowed. */
function selectionViolation(
  labels: readonly string[],
  options: readonly string[],
  limits: {
    readonly multi: boolean;
    readonly minSelected?: number;
    readonly maxSelected?: number;
    /** The text under "Other" counts as one more answer. */
    readonly other: boolean;
  },
): FormViolationKind | null {
  if (new Set(labels).size !== labels.length) return 'wrong_type';
  if (labels.some((label) => !options.includes(label))) return 'unknown_option';

  const count = labels.length + (limits.other ? 1 : 0);
  if (!limits.multi) return count > 1 ? 'multiple_not_allowed' : null;
  if (
    count < (limits.minSelected ?? 1) ||
    count > (limits.maxSelected ?? Number.POSITIVE_INFINITY)
  ) {
    return 'selection_count';
  }

  return null;
}

/** What is wrong with a non-empty value of a field, or `null`. */
function fieldValueViolation(
  field: FormField,
  value: Exclude<FormValue, null>,
): FormViolationKind | null {
  switch (field.kind) {
    case 'text':
    case 'multiline': {
      if (typeof value !== 'string') return 'wrong_type';

      const max =
        field.maxLength ??
        (field.kind === 'text'
          ? FORM_TEXT_MAX_LENGTH
          : FORM_MULTILINE_MAX_LENGTH);

      const min = field.kind === 'text' ? (field.minLength ?? 0) : 0;
      if (value.length < min || value.length > max) return 'out_of_range';
      if (field.kind === 'text' && field.format === 'email') {
        return EMAIL_PATTERN.test(value) ? null : 'bad_format';
      }
      if (field.kind === 'text' && field.format === 'url') {
        return validUrl(value) ? null : 'bad_format';
      }

      return null;
    }
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return 'wrong_type';
      }
      if (field.integer && !Number.isInteger(value)) return 'not_integer';
      if (
        (field.min !== undefined && value < field.min) ||
        (field.max !== undefined && value > field.max)
      ) {
        return 'out_of_range';
      }

      return null;
    case 'date':
      if (typeof value !== 'string') return 'wrong_type';
      if (!validDate(value, field.withTime)) return 'bad_format';
      // Dates of one format compare as strings.
      if (
        (field.min !== undefined && value < field.min) ||
        (field.max !== undefined && value > field.max)
      ) {
        return 'out_of_range';
      }

      return null;
    case 'select':
      if (!Array.isArray(value)) return 'wrong_type';

      return selectionViolation(value, field.options, {
        multi: field.multi,
        minSelected: field.minSelected,
        maxSelected: field.maxSelected,
        other: false,
      });
    case 'checkbox':
      return typeof value === 'boolean' ? null : 'wrong_type';
  }
}

function fieldViolation(
  field: FormField,
  value: FormValue | undefined,
): FormViolationKind | null {
  if (isFormValueEmpty(value)) return field.required ? 'required' : null;

  return fieldValueViolation(field, value);
}

function choiceViolation(
  step: ChoiceStep,
  value: FormValue | undefined,
  other: string | undefined,
): FormViolationKind | null {
  if (other !== undefined && !step.allowOther) return 'unknown_id';
  if (isFormValueEmpty(value) && other === undefined) return null;

  const labels = isFormValueEmpty(value) ? [] : value;
  if (!Array.isArray(labels)) return 'wrong_type';

  return selectionViolation(
    labels,
    step.options.map((option) => option.label),
    {
      multi: step.multiSelect,
      minSelected: step.minSelected,
      maxSelected: step.maxSelected,
      other: other !== undefined,
    },
  );
}

/**
 * The one check of a form's answers: the violations by the id of a step or a field, empty when the answers
 * fit. A `choice` step is never required — the user may leave it; a field is, unless `required: false`.
 */
export function formViolations(
  form: Pick<Form, 'steps'>,
  answers: FormAnswers,
): FormViolation[] {
  const violations: FormViolation[] = [];

  const add = (id: string, kind: FormViolationKind | null) => {
    if (kind !== null) violations.push({ id, kind });
  };

  const fields = formFields(form);
  const choices = form.steps.filter((step) => step.kind === 'choice');

  const known = new Set([
    ...fields.map((field) => field.id),
    ...choices.map((step) => step.id),
  ]);

  const choiceIds = new Set(choices.map((step) => step.id));

  for (const id of Object.keys(answers.values)) {
    if (!known.has(id)) add(id, 'unknown_id');
  }

  for (const id of Object.keys(answers.other)) {
    if (!choiceIds.has(id)) add(id, 'unknown_id');
  }

  for (const step of choices) {
    add(
      step.id,
      choiceViolation(step, answers.values[step.id], answers.other[step.id]),
    );
  }

  for (const field of fields) {
    add(field.id, fieldViolation(field, answers.values[field.id]));
  }

  return violations;
}

/** What makes a form inconsistent beyond the shape of its parts: ids, the field count, bounds and defaults. */
function formIssues(form: z.infer<typeof FormShapeSchema>): {
  readonly path: (string | number)[];
  readonly message: string;
}[] {
  const issues: { path: (string | number)[]; message: string }[] = [];

  const ids = [
    ...form.steps.map((step) => step.id),
    ...formFields(form).map((field) => field.id),
  ];

  if (new Set(ids).size !== ids.length) {
    issues.push({ path: ['steps'], message: 'ids of steps and fields repeat' });
  }
  if (formFields(form).length > FORM_FIELDS_MAX) {
    issues.push({
      path: ['steps'],
      message: `at most ${FORM_FIELDS_MAX} fields in the whole form`,
    });
  }

  for (const [stepIndex, step] of form.steps.entries()) {
    if (step.kind === 'choice') {
      const labels = step.options.map((option) => option.label);
      if (new Set(labels).size !== labels.length) {
        issues.push({
          path: ['steps', stepIndex, 'options'],
          message: 'option labels repeat',
        });
      }
      if (boundsCrossed(step.minSelected, step.maxSelected)) {
        issues.push({
          path: ['steps', stepIndex, 'minSelected'],
          message: 'minSelected is above maxSelected',
        });
      }

      continue;
    }

    for (const [sectionIndex, section] of step.sections.entries()) {
      for (const [fieldIndex, field] of section.fields.entries()) {
        const path = [
          'steps',
          stepIndex,
          'sections',
          sectionIndex,
          'fields',
          fieldIndex,
        ];

        issues.push(
          ...fieldIssues(field).map((message) => ({ path, message })),
        );
      }
    }
  }

  return issues;
}

function boundsCrossed(min: number | undefined, max: number | undefined) {
  return min !== undefined && max !== undefined && min > max;
}

/** What is wrong with one field's own settings: crossed bounds, repeated options, a default the field refuses. */
function fieldIssues(field: FormField): string[] {
  const issues: string[] = [];
  if (
    field.kind === 'text' &&
    boundsCrossed(field.minLength, field.maxLength)
  ) {
    issues.push('minLength is above maxLength');
  }
  if (field.kind === 'number' && boundsCrossed(field.min, field.max)) {
    issues.push('min is above max');
  }
  if (field.kind === 'select') {
    if (new Set(field.options).size !== field.options.length) {
      issues.push('options repeat');
    }
    if (boundsCrossed(field.minSelected, field.maxSelected)) {
      issues.push('minSelected is above maxSelected');
    }
  }
  if (field.kind === 'date') {
    const format = field.withTime ? 'YYYY-MM-DDTHH:mm' : 'YYYY-MM-DD';
    if (
      [field.min, field.max].some(
        (bound) => bound !== undefined && !validDate(bound, field.withTime),
      )
    ) {
      issues.push(`min and max are dates ${format}`);
    }
    if (
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    ) {
      issues.push('min is after max');
    }
  }
  if (field.default !== undefined && !isFormValueEmpty(field.default)) {
    const kind = fieldValueViolation(field, field.default);
    if (kind !== null) issues.push(`default: ${kind}`);
  }

  return issues;
}

const FormShapeSchema = z.strictObject({
  title: z.string().min(1).max(FORM_TITLE_MAX_LENGTH).optional(),
  steps: z
    .array(FormStepSchema)
    .min(1)
    .max(FORM_STEPS_MAX)
    .describe('Several steps show one at a time; one step shows at once'),
});

/** The form, closed: ids unique across steps and fields, at most twelve fields, consistent bounds and defaults. */
export const FormSchema = FormShapeSchema.superRefine((form, ctx) => {
  for (const issue of formIssues(form)) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }
});
export type Form = z.infer<typeof FormSchema>;
