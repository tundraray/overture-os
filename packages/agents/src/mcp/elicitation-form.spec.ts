import type { FormField, TaskStatus } from '@overture-os/contracts';

import { elicitationForm, elicitResultOf } from './elicitation-form';

type RequestedSchema = Parameters<typeof elicitationForm>[0];
type ElicitationRefusal = Extract<
  ReturnType<typeof elicitationForm>,
  { kind: 'refused' }
>['reason'];

const TOOL = 'create_task';

function schemaOf(
  properties: Record<string, unknown>,
  required: string[] = [],
): RequestedSchema {
  return { type: 'object', properties, required } as RequestedSchema;
}

function onlyField(schema: RequestedSchema): FormField {
  const built = elicitationForm(schema, TOOL);
  if (built.kind !== 'form') throw new Error(`refused: ${built.detail}`);
  const [step] = built.form.steps;
  if (step?.kind !== 'fields') throw new Error('a request is one fields step');
  const field = step.sections[0]?.fields[0];
  if (field === undefined) throw new Error('no field');
  return field;
}

const many = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `p${index}`,
      { type: 'string' },
    ]),
  );

// AC-04.1: each type and format of a flat schema becomes the field of its kind, with its title, description,
// required mark and default.
describe('a requested schema becomes one field of its kind per property (AC-04.1)', () => {
  it.each<[string, RequestedSchema, Partial<FormField>]>([
    [
      'a required string is a plain text field with its title and description',
      schemaOf(
        { name: { type: 'string', title: 'Name', description: 'Full name' } },
        ['name'],
      ),
      {
        kind: 'text',
        id: 'name',
        label: 'Name',
        hint: 'Full name',
        required: true,
        format: 'plain',
      },
    ],
    [
      'a string not in required is optional, labelled by its name',
      schemaOf({ note: { type: 'string', default: 'none' } }),
      { kind: 'text', label: 'note', required: false, default: 'none' },
    ],
    [
      'an email string is a text field of the email format',
      schemaOf({ mail: { type: 'string', format: 'email' } }),
      { kind: 'text', format: 'email' },
    ],
    [
      'a uri string is a text field of the url format',
      schemaOf({ link: { type: 'string', format: 'uri' } }),
      { kind: 'text', format: 'url' },
    ],
    [
      'a date string is a date field',
      schemaOf({
        due: { type: 'string', format: 'date', default: '2026-12-31' },
      }),
      { kind: 'date', withTime: false, default: '2026-12-31' },
    ],
    [
      'a date-time string is a date field with time, its default cut to minutes',
      schemaOf({
        at: {
          type: 'string',
          format: 'date-time',
          default: '2026-12-31T09:30:00Z',
        },
      }),
      { kind: 'date', withTime: true, default: '2026-12-31T09:30' },
    ],
    [
      'an integer is a whole number field with its bounds',
      schemaOf({ count: { type: 'integer', minimum: 1, maximum: 9 } }),
      { kind: 'number', integer: true, min: 1, max: 9 },
    ],
    [
      'a number is a number field',
      schemaOf({ share: { type: 'number', default: 0.5 } }),
      { kind: 'number', integer: false, default: 0.5 },
    ],
    [
      'a boolean is a checkbox',
      schemaOf({ urgent: { type: 'boolean', default: true } }),
      { kind: 'checkbox', default: true },
    ],
    [
      'an enumeration is a single list of its values',
      schemaOf({ size: { type: 'string', enum: ['s', 'm'], default: 'm' } }),
      { kind: 'select', multi: false, options: ['s', 'm'], default: ['m'] },
    ],
    [
      'a titled enumeration is a list of its titles',
      schemaOf({
        size: {
          type: 'string',
          oneOf: [
            { const: 's', title: 'Small' },
            { const: 'm', title: 'Medium' },
          ],
          default: 'm',
        },
      }),
      { kind: 'select', options: ['Small', 'Medium'], default: ['Medium'] },
    ],
    [
      'a legacy enumeration takes its enumNames as labels',
      schemaOf({
        size: {
          type: 'string',
          enum: ['s', 'm'],
          enumNames: ['Small', 'Medium'],
        },
      }),
      { kind: 'select', options: ['Small', 'Medium'] },
    ],
    [
      'an array of an enumeration is a multiple list with its counts',
      schemaOf({
        tags: {
          type: 'array',
          minItems: 1,
          maxItems: 2,
          items: {
            anyOf: [
              { const: 'a', title: 'Alpha' },
              { const: 'b', title: 'Beta' },
              { const: 'c', title: 'Gamma' },
            ],
          },
          default: ['b'],
        },
      }),
      {
        kind: 'select',
        multi: true,
        options: ['Alpha', 'Beta', 'Gamma'],
        minSelected: 1,
        maxSelected: 2,
        default: ['Beta'],
      },
    ],
  ])('%s', (_case, schema, expected) => {
    expect(onlyField(schema)).toMatchObject(expected);
  });
});

// AC-04.4: a schema the form does not express gets no card.
describe('a schema the form does not express is refused (AC-04.4)', () => {
  it.each<[string, RequestedSchema, ElicitationRefusal]>([
    [
      'a nested object',
      schemaOf({ address: { type: 'object', properties: {} } }),
      'unsupported_property',
    ],
    ['thirteen properties', schemaOf(many(13)), 'too_many_fields'],
    [
      'an enumeration of 51 values',
      schemaOf({
        pick: {
          type: 'string',
          enum: Array.from({ length: 51 }, (_, index) => `v${index}`),
        },
      }),
      'too_many_options',
    ],
    [
      'a default outside its bounds',
      schemaOf({ count: { type: 'integer', maximum: 3, default: 5 } }),
      'form_invalid',
    ],
  ])('%s', (_case, schema, reason) => {
    expect(elicitationForm(schema, TOOL)).toMatchObject({
      kind: 'refused',
      reason,
    });
  });

  it('twelve properties still make a card', () => {
    expect(elicitationForm(schemaOf(many(12)), TOOL).kind).toBe('form');
  });
});

const SCHEMA = schemaOf(
  {
    size: {
      type: 'string',
      oneOf: [
        { const: 's', title: 'Small' },
        { const: 'm', title: 'Medium' },
      ],
    },
    tags: { type: 'array', items: { type: 'string', enum: ['x', 'y'] } },
    at: { type: 'string', format: 'date-time' },
    count: { type: 'integer' },
    note: { type: 'string' },
  },
  ['size'],
);

// AC-04.2, AC-04.3: how the question closed decides what the server gets.
describe('the closed question is the server’s answer (AC-04.2, AC-04.3)', () => {
  it.each<[string, TaskStatus, unknown, unknown]>([
    [
      'an answer is accept with the values of the schema by property name',
      'completed',
      {
        approve: true,
        answers: {
          values: {
            size: ['Medium'],
            tags: ['y', 'x'],
            at: '2026-12-31T09:30',
            count: 3,
            note: '',
          },
          other: {},
        },
      },
      {
        action: 'accept',
        content: {
          size: 'm',
          tags: ['y', 'x'],
          at: '2026-12-31T09:30:00Z',
          count: 3,
        },
      },
    ],
    [
      '«Не отправлять» is decline',
      'completed',
      { approve: false },
      { action: 'decline' },
    ],
    ['a stopped question is cancel', 'stopped', null, { action: 'cancel' }],
    [
      'a question still open when the wait ends is cancel',
      'waiting',
      null,
      { action: 'cancel' },
    ],
  ])('%s', (_case, status, result, expected) => {
    expect(elicitResultOf({ status, result }, SCHEMA)).toEqual(expected);
  });
});
