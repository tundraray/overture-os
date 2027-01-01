import preview from '#.storybook/preview';

import { Checkbox } from '@ui/elements/checkbox';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from '@ui/elements/field';
import { Input } from '@ui/elements/input';

const meta = preview.meta({
  title: 'Components/Forms/Field',
  component: Field,
  parameters: {
    docs: {
      description: {
        component:
          'The parts a form is built of: label, control, description and error, in groups. The control names its description and error in `aria-describedby` and is `aria-invalid` with an error; the error is announced as an alert.',
      },
    },
  },
});

export const Text = meta.story({
  render: () => (
    <Field className="max-w-sm">
      <FieldLabel htmlFor="field-name">Button name</FieldLabel>
      <Input id="field-name" aria-describedby="field-name-hint" />
      <FieldDescription id="field-name-hint">
        People see "Sign in with Okta".
      </FieldDescription>
    </Field>
  ),
});

export const WithError = meta.story({
  render: () => (
    <Field data-invalid className="max-w-sm">
      <FieldLabel htmlFor="field-address">Address</FieldLabel>
      <Input id="field-address" aria-invalid aria-describedby="field-error" />
      <FieldError id="field-error">Enter the address.</FieldError>
    </Field>
  ),
});

export const Disabled = meta.story({
  render: () => (
    <Field data-disabled="true" className="max-w-sm">
      <FieldLabel htmlFor="field-off">Client ID</FieldLabel>
      <Input id="field-off" disabled defaultValue="0oa1b2c3" />
    </Field>
  ),
});

export const Group = meta.story({
  render: () => (
    <FieldGroup className="max-w-sm">
      <FieldSet>
        <FieldLegend>Copies</FieldLegend>
        <Field orientation="horizontal">
          <Checkbox id="field-copy" defaultChecked />
          <FieldLabel htmlFor="field-copy">Send me a copy</FieldLabel>
        </Field>
      </FieldSet>
      <FieldSeparator>or</FieldSeparator>
      <Field>
        <FieldLabel htmlFor="field-mail">Email</FieldLabel>
        <Input id="field-mail" type="email" />
      </Field>
    </FieldGroup>
  ),
});
