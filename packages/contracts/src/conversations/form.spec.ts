import { describe, expect, it } from 'vitest';

import {
  type FormAnswers,
  FormSchema,
  type FormViolation,
  formViolations,
} from './form';

// chat-forms AC-01.4, KD-2: the one check of a form's answers, shared by the web and `POST /api/decisions/:decisionId`.
// Catches an answer that passes although a required field is empty, a number is out of bounds or not whole, a value
// has the wrong format or kind, a label is not among the options, the count of chosen labels breaks the limits,
// several answers are given where one is allowed, an id is unknown, or "Other" is written where the step allows none.
const form = FormSchema.parse({
  steps: [
    {
      kind: 'choice',
      id: 'period',
      header: 'Period',
      question: 'Which period should the report cover?',
      options: [{ label: 'Week' }, { label: 'Month' }],
    },
    {
      kind: 'choice',
      id: 'parts',
      header: 'Parts',
      question: 'What should the report include?',
      options: [{ label: 'Tables' }, { label: 'Charts' }, { label: 'Notes' }],
      multiSelect: true,
      maxSelected: 2,
    },
    {
      kind: 'choice',
      id: 'format',
      header: 'Format',
      question: 'Which file format?',
      options: [{ label: 'PDF' }, { label: 'CSV' }],
      allowOther: false,
    },
    {
      kind: 'fields',
      id: 'details',
      header: 'Details',
      title: 'Report details',
      sections: [
        {
          fields: [
            { kind: 'text', id: 'email', label: 'Email', format: 'email' },
            {
              kind: 'text',
              id: 'site',
              label: 'Site',
              format: 'url',
              required: false,
            },
            {
              kind: 'number',
              id: 'copies',
              label: 'Copies',
              integer: true,
              min: 1,
              max: 10,
            },
            { kind: 'date', id: 'due', label: 'Due', required: false },
            {
              kind: 'select',
              id: 'tags',
              label: 'Tags',
              options: ['Sales', 'Costs', 'Staff'],
              multi: true,
              minSelected: 2,
              required: false,
            },
            {
              kind: 'select',
              id: 'owner',
              label: 'Owner',
              options: ['Anna', 'Boris'],
              required: false,
            },
            { kind: 'checkbox', id: 'urgent', label: 'Urgent' },
          ],
        },
      ],
    },
  ],
});

const valid: FormAnswers = {
  values: {
    period: ['Month'],
    parts: ['Tables', 'Charts'],
    email: 'anna@example.com',
    site: 'https://example.com',
    copies: 3,
    due: '2026-12-15',
    tags: ['Sales', 'Costs'],
    urgent: false,
  },
  other: {},
};

function answers(
  values: FormAnswers['values'],
  other: FormAnswers['other'] = {},
): FormAnswers {
  return { values: { ...valid.values, ...values }, other };
}

describe('formViolations', () => {
  it.each<[string, FormAnswers, FormViolation[]]>([
    ['answers that fit', valid, []],
    [
      'an unknown id',
      answers({ city: 'Paris' }),
      [{ id: 'city', kind: 'unknown_id' }],
    ],
    [
      'a value of the wrong kind',
      answers({ copies: '3' }),
      [{ id: 'copies', kind: 'wrong_type' }],
    ],
    [
      'an empty required field',
      answers({ email: '' }),
      [{ id: 'email', kind: 'required' }],
    ],
    [
      'a number out of bounds',
      answers({ copies: 11 }),
      [{ id: 'copies', kind: 'out_of_range' }],
    ],
    [
      'a fraction where a whole number is asked',
      answers({ copies: 2.5 }),
      [{ id: 'copies', kind: 'not_integer' }],
    ],
    [
      'a wrong format',
      answers({ due: '15.12.2026' }),
      [{ id: 'due', kind: 'bad_format' }],
    ],
    [
      'a label not among the options',
      answers({ period: ['Year'] }),
      [{ id: 'period', kind: 'unknown_option' }],
    ],
    [
      'fewer labels than minSelected',
      answers({ tags: ['Sales'] }),
      [{ id: 'tags', kind: 'selection_count' }],
    ],
    [
      'more labels than maxSelected, "Other" counted',
      answers({ parts: ['Tables', 'Charts'] }, { parts: 'Totals' }),
      [{ id: 'parts', kind: 'selection_count' }],
    ],
    [
      'two answers without multiSelect',
      answers({ period: ['Week'] }, { period: 'A day' }),
      [{ id: 'period', kind: 'multiple_not_allowed' }],
    ],
    [
      'two answers without multi',
      answers({ owner: ['Anna', 'Boris'] }),
      [{ id: 'owner', kind: 'multiple_not_allowed' }],
    ],
    [
      'text under "Other" on a step without allowOther',
      answers({}, { format: 'Word' }),
      [{ id: 'format', kind: 'unknown_id' }],
    ],
  ])('%s', (_, given, expected) => {
    expect(formViolations(form, given)).toEqual(expected);
  });
});

const choice = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: 'choice',
  id,
  header: 'Pick',
  question: 'Which one?',
  options: [{ label: 'A' }, { label: 'B' }],
  ...extra,
});
const fields = (...list: Record<string, unknown>[]) => ({
  kind: 'fields',
  id: 'details',
  header: 'Details',
  title: 'Details',
  sections: [{ fields: list }],
});
const text = (id: string) => ({ kind: 'text', id, label: id });

// chat-forms KD-2: a form the agent sends is closed beyond the shape of its parts. Catches a form accepted although
// its ids repeat, it holds more than twelve fields, its labels repeat, or its bounds cross or are not dates.
describe('FormSchema', () => {
  it.each<[string, unknown[], string]>([
    [
      'a step id repeated by a step',
      [choice('a'), choice('a')],
      'ids of steps and fields repeat',
    ],
    [
      'a step id repeated by a field',
      [choice('a'), fields(text('a'))],
      'ids of steps and fields repeat',
    ],
    [
      'thirteen fields',
      [fields(...Array.from({ length: 13 }, (_, index) => text(`f${index}`)))],
      'at most 12 fields in the whole form',
    ],
    [
      'repeated option labels',
      [choice('a', { options: [{ label: 'A' }, { label: 'A' }] })],
      'option labels repeat',
    ],
    [
      'repeated select options',
      [fields({ kind: 'select', id: 's', label: 'S', options: ['A', 'A'] })],
      'options repeat',
    ],
    [
      'minSelected above maxSelected of a step',
      [choice('a', { multiSelect: true, minSelected: 2, maxSelected: 1 })],
      'minSelected is above maxSelected',
    ],
    [
      'minSelected above maxSelected of a select',
      [
        fields({
          kind: 'select',
          id: 's',
          label: 'S',
          options: ['A', 'B', 'C'],
          multi: true,
          minSelected: 3,
          maxSelected: 2,
        }),
      ],
      'minSelected is above maxSelected',
    ],
    [
      'min above max of a number',
      [fields({ kind: 'number', id: 'n', label: 'N', min: 5, max: 1 })],
      'min is above max',
    ],
    [
      'a date bound that is not a date',
      [fields({ kind: 'date', id: 'd', label: 'D', min: '2026-13-01' })],
      'min and max are dates YYYY-MM-DD',
    ],
    [
      'a date min after its max',
      [
        fields({
          kind: 'date',
          id: 'd',
          label: 'D',
          min: '2026-12-31',
          max: '2026-12-01',
        }),
      ],
      'min is after max',
    ],
  ])('refuses %s', (_, steps, message) => {
    const parsed = FormSchema.safeParse({ steps });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      message,
    ]);
  });
});
