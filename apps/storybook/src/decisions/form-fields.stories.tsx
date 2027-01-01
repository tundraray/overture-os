import preview from '#.storybook/preview';
import { useState } from 'react';

import type { FieldsStep, FormField } from '@overture-os/contracts';

import { FieldRow, initialDraft, type FieldDraft } from '@ui/question-form';
import { FieldsStepBody } from '@ui/question-form/form-fields';

import { FIELDS } from './question-forms';

const [first] = FIELDS.steps;
if (first?.kind !== 'fields') throw new Error('The step has fields.');

const STEP: FieldsStep = first;

type DemoProps = {
  errors?: Record<string, string>;
  disabled?: boolean;
};

function Demo({ errors = {}, disabled = false }: DemoProps) {
  const [draft, setDraft] = useState(() => initialDraft(FIELDS));
  return (
    <div className="max-w-2xl">
      <FieldsStepBody
        step={STEP}
        draft={draft}
        errors={errors}
        disabled={disabled}
        onChange={(id, value) =>
          setDraft((was) => ({
            ...was,
            fields: { ...was.fields, [id]: value },
          }))
        }
        onBlur={() => undefined}
      />
    </div>
  );
}

function Row({
  field,
  initial = '',
  error = null,
}: {
  field: FormField;
  initial?: FieldDraft;
  error?: string | null;
}) {
  const [value, setValue] = useState(initial);
  return (
    <div className="@container max-w-2xl">
      <FieldRow
        field={field}
        value={value}
        error={error}
        disabled={false}
        onChange={setValue}
        onBlur={() => undefined}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Questions and forms/Form fields',
  component: FieldRow,
  args: {
    field: {
      kind: 'text',
      id: 'title',
      label: 'Title',
      format: 'plain',
      required: true,
    },
    value: '',
    error: null,
    disabled: false,
    onChange: () => undefined,
    onBlur: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component:
          'The fields of a step, in sections. From a body 560 px wide the label stands on the left, otherwise, and always for a multiline field, above the input. A number takes digits, one decimal mark and a minus, with no fraction for a whole number; ↑ and ↓change it by one. A multiline field grows from three lines to eight and then scrolls; Enter breaks the line. An email or web address field opens the matching keyboard on a phone. A checkbox always has a value and is never marked optional. The hint, "optional" and the error are the description of the input; a required field has `aria-required`, a wrong one `aria-invalid`. An error says what to fix.',
      },
    },
  },
});

export const Sections = meta.story({ render: () => <Demo /> });

export const Errors = meta.story({
  render: () => (
    <Demo
      errors={{
        title: 'Fill in this field',
        watcher: 'Enter an email address',
      }}
    />
  ),
});

export const Disabled = meta.story({ render: () => <Demo disabled /> });

export const Invalid = meta.story({
  render: () => (
    <Row
      field={{
        kind: 'number',
        id: 'orders',
        label: 'Orders',
        integer: true,
        required: false,
        unit: 'pcs',
        hint: 'Orders affected by the failure.',
      }}
      initial="0"
      error="At least 1"
    />
  ),
});

export const LongLabel = meta.story({
  render: () => (
    <Row
      field={{
        kind: 'multiline',
        id: 'long',
        label:
          'Describe what the customer saw on the screen when the payment did not go through',
        required: true,
      }}
    />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo />,
});
