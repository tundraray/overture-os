import type {
  ElicitRequestFormParams,
  ElicitResult,
  PrimitiveSchemaDefinition,
} from '@modelcontextprotocol/client';
import { z } from 'zod';

import {
  FORM_FIELD_HINT_MAX_LENGTH,
  FORM_FIELD_LABEL_MAX_LENGTH,
  FORM_FIELDS_MAX,
  FORM_FIELDS_TITLE_MAX_LENGTH,
  FORM_SELECT_OPTIONS_MAX,
  FormAnswersSchema,
  FormSchema,
  isFormValueEmpty,
  type Form,
  type FormAnswers,
  type TaskStatus,
} from '@overture-os/contracts';

/** The schema an MCP server sends with `elicitation/create`: a flat object of primitive properties. */
type RequestedSchema = ElicitRequestFormParams['requestedSchema'];

/** Why a server's request gets `cancel` without a card. */
type ElicitationRefusal =
  | 'unsupported_property'
  | 'too_many_fields'
  | 'too_many_options'
  | 'form_invalid';

/** The form of a server's request, or why the form cannot express it; `detail` names no value of the request. */
type ElicitationForm =
  | { readonly kind: 'form'; readonly form: Form }
  | {
      readonly kind: 'refused';
      readonly reason: ElicitationRefusal;
      readonly detail: string;
    };

type FieldInput = z.input<typeof FormSchema>['steps'][number] & {
  readonly kind: 'fields';
};
type FieldDraft = FieldInput['sections'][number]['fields'][number];

/** The one step of a request's form: its id cannot be a property name of a schema the SDK accepted. */
const REQUEST_STEP_ID = '$request';
const REQUEST_STEP_HEADER = 'Request';

/** An option of a list property: the value the server gets and the label the user picks. */
interface ListOption {
  readonly value: string;
  readonly label: string;
}

/** The options of a single or multiple enumeration, labelled by their titles where the server gave them; `null` — not a list. */
function optionsOf(property: PrimitiveSchemaDefinition): ListOption[] | null {
  if (property.type === 'array') {
    const { items } = property;
    return 'anyOf' in items
      ? items.anyOf.map((option) => ({
          value: option.const,
          label: option.title,
        }))
      : items.enum.map((value) => ({ value, label: value }));
  }
  if ('oneOf' in property) {
    return property.oneOf.map((option) => ({
      value: option.const,
      label: option.title,
    }));
  }
  if ('enum' in property) {
    const names = 'enumNames' in property ? property.enumNames : undefined;
    return property.enum.map((value, index) => ({
      value,
      label: names?.[index] ?? value,
    }));
  }

  return null;
}

function labelOf(options: readonly ListOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** A positive count, or none: the form takes a lower bound only from one. */
function atLeastOne(count: number | undefined): number | undefined {
  return count !== undefined && count >= 1 ? count : undefined;
}

/** One property as a field of the form, or why it is not one. */
function fieldOf(
  id: string,
  property: PrimitiveSchemaDefinition,
  required: boolean,
): FieldDraft | ElicitationRefusal {
  const common = {
    id,
    label: (property.title ?? id).slice(0, FORM_FIELD_LABEL_MAX_LENGTH),
    ...(property.description
      ? { hint: property.description.slice(0, FORM_FIELD_HINT_MAX_LENGTH) }
      : {}),
    required,
  };

  const options = optionsOf(property);
  if (options !== null) {
    if (options.length > FORM_SELECT_OPTIONS_MAX) return 'too_many_options';

    const labels = options.map((option) => option.label);
    if (property.type === 'array') {
      return {
        kind: 'select',
        ...common,
        options: labels,
        multi: true,
        minSelected: atLeastOne(property.minItems),
        maxSelected: atLeastOne(property.maxItems),
        default: property.default?.map((value) => labelOf(options, value)),
      };
    }

    const single = property.default as string | undefined;
    return {
      kind: 'select',
      ...common,
      options: labels,
      default: single === undefined ? undefined : [labelOf(options, single)],
    };
  }

  switch (property.type) {
    case 'boolean':
      return { kind: 'checkbox', ...common, default: property.default };
    case 'number':
    case 'integer':
      return {
        kind: 'number',
        ...common,
        integer: property.type === 'integer',
        min: property.minimum,
        max: property.maximum,
        default: property.default,
      };
    case 'string':
      if (!('format' in property) || property.format === undefined) {
        return textField(common, property);
      }
      if (property.format === 'date' || property.format === 'date-time') {
        const withTime = property.format === 'date-time';
        return {
          kind: 'date',
          ...common,
          withTime,
          default: property.default?.slice(0, withTime ? 16 : 10),
        };
      }

      return textField(common, property);
    default:
      return 'unsupported_property';
  }
}

function textFormatOf(format: string | undefined): 'email' | 'url' | 'plain' {
  if (format === 'email') return 'email';

  return format === 'uri' ? 'url' : 'plain';
}

function textField(
  common: Pick<FieldDraft, 'id' | 'label' | 'hint' | 'required'>,
  property: Extract<PrimitiveSchemaDefinition, { readonly maxLength?: number }>,
): FieldDraft {
  return {
    kind: 'text',
    ...common,
    format: textFormatOf(property.format),
    minLength: atLeastOne(property.minLength),
    maxLength: property.maxLength,
    default: property.default,
  };
}

/**
 * A server's requested schema as a form of one `fields` step: a property is a field by
 * its name, its title the label, its description the hint, listed in `required` — required. A schema the form does
 * not express (a nested object, more than twelve properties, a list over fifty options, a bound or a default the
 * form refuses) is refused. `title` — the called tool, the step's title.
 */
export function elicitationForm(
  schema: RequestedSchema,
  title: string,
): ElicitationForm {
  const entries = Object.entries(schema.properties);
  if (entries.length > FORM_FIELDS_MAX) {
    return {
      kind: 'refused',
      reason: 'too_many_fields',
      detail: `${entries.length} properties`,
    };
  }

  const required = new Set(schema.required ?? []);
  const fields: FieldDraft[] = [];

  for (const [id, property] of entries) {
    const field = fieldOf(id, property, required.has(id));
    if (typeof field === 'string') {
      return { kind: 'refused', reason: field, detail: `property ${id}` };
    }

    fields.push(field);
  }

  const parsed = FormSchema.safeParse({
    steps: [
      {
        kind: 'fields',
        id: REQUEST_STEP_ID,
        header: REQUEST_STEP_HEADER,
        title: title.slice(0, FORM_FIELDS_TITLE_MAX_LENGTH),
        sections: [{ fields }],
      },
    ],
  });

  return parsed.success
    ? { kind: 'form', form: parsed.data }
    : {
        kind: 'refused',
        reason: 'form_invalid',
        detail: parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
      };
}

/**
 * The answers as the server's `content`: values by the property names, the chosen labels of a list mapped
 * back to the values of the schema, a date with time as an RFC 3339 time in UTC; an empty answer is left out.
 */
function elicitationContent(
  schema: RequestedSchema,
  answers: FormAnswers,
): NonNullable<ElicitResult['content']> {
  const content: NonNullable<ElicitResult['content']> = {};

  for (const [id, property] of Object.entries(schema.properties)) {
    const value = answers.values[id];
    if (isFormValueEmpty(value)) continue;

    const options = optionsOf(property);
    if (options !== null && Array.isArray(value)) {
      const values = value.map((label) => optionValue(options, label));
      // A single choice holds one label: the answers passed the form's check.
      content[id] = property.type === 'array' ? values : values.join('');
      continue;
    }

    content[id] =
      'format' in property && property.format === 'date-time'
        ? `${String(value)}:00Z`
        : (value as string | number | boolean);
  }

  return content;
}

/** A label of the answers is one of the form's: they passed its check (`formViolations`) before they were saved. */
function optionValue(options: readonly ListOption[], label: string): string {
  const option = options.find((candidate) => candidate.label === label);
  if (option === undefined) {
    throw new Error(`the answer "${label}" is none of the form's options`);
  }

  return option.value;
}

/** What the server gets when nobody answered its request. */
export const CANCEL: ElicitResult = { action: 'cancel' };

/** The decision on a server's request as the decision operation saves it: an accept always with its answers. */
const ElicitationDecisionSchema = z.discriminatedUnion('approve', [
  z.object({ approve: z.literal(true), answers: FormAnswersSchema }),
  z.object({ approve: z.literal(false) }),
]);

/**
 * What the server gets for its request from the question it became: an answer — `accept` with
 * the answers, «Не отправлять» — `decline`; a question stopped (the agent's stop, the end of the call, the wait's
 * limit) or still open — `cancel`.
 */
export function elicitResultOf(
  question: { readonly status: TaskStatus; readonly result: unknown },
  schema: RequestedSchema,
): ElicitResult {
  if (question.status !== 'completed') return CANCEL;

  const decision = ElicitationDecisionSchema.parse(question.result);
  return decision.approve
    ? {
        action: 'accept',
        content: elicitationContent(schema, decision.answers),
      }
    : { action: 'decline' };
}
