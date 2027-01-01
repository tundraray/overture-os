import preview from '#.storybook/preview';

import {
  AdminForm,
  AdminRadioField,
  AdminSelectField,
  AdminTextField,
  FormWarning,
  type AdminFormProps,
} from '@ui/elements/admin-form';

type Values = {
  name: string;
  hours: string;
  note: string;
  mode: 'shared' | 'oauth';
  role: string | null;
};

const VALUES: Values = {
  name: 'Tracker',
  hours: '8',
  note: '',
  mode: 'shared',
  role: null,
};

function Demo(
  props: Partial<
    Pick<
      AdminFormProps<Values>,
      'initialValues' | 'validate' | 'onSubmit' | 'hasChange'
    >
  >,
) {
  return (
    <AdminForm<Values>
      variant="page"
      initialValues={VALUES}
      validate={() => ({})}
      onSubmit={() => Promise.resolve()}
      submitLabel="Save"
      onCancel={() => undefined}
      logEvent="story: form"
      {...props}
    >
      {({ values, set, field }) => (
        <>
          <AdminTextField
            {...field('name')}
            label="Name"
            value={values.name}
            onChange={(value) => set('name', value)}
            hint="People see it in the list of connections."
          />
          <AdminTextField
            {...field('hours')}
            label="Session length"
            value={values.hours}
            onChange={(value) => set('hours', value)}
            suffix="hours"
            inputClassName="w-24"
            inputMode="decimal"
          />
          <AdminRadioField
            label="Sign-in"
            value={values.mode}
            onChange={(value) => set('mode', value)}
            options={[
              {
                value: 'shared',
                label: 'Shared token',
                hint: 'One token for everyone.',
              },
              { value: 'oauth', label: 'OAuth' },
            ]}
            warning={
              values.mode === 'shared'
                ? 'Everyone acts under one account of the server.'
                : undefined
            }
          />
          <AdminSelectField
            {...field('role')}
            label="Role"
            value={values.role}
            emptyText="Choose a role"
            options={[
              { value: 'sales', label: 'Sales' },
              { value: 'support', label: 'Support' },
            ]}
            onChange={(value) => set('role', value)}
          />
          <AdminTextField
            {...field('note')}
            label="Note"
            optional="(optional)"
            multiline
            value={values.note}
            onChange={(value) => set('note', value)}
          />
        </>
      )}
    </AdminForm>
  );
}

const meta = preview.meta({
  title: 'Components/Forms/Admin form',
  parameters: {
    docs: {
      description: {
        component:
          'The form of the admin panel and its fields. How a form is composed, saved and refused is on the page of the settings form. `FormWarning` names the consequence of a setting at the field it belongs to and never blocks saving.',
      },
    },
  },
});

export const Page = meta.story({ render: () => <Demo /> });

export const Warning = meta.story({
  render: () => (
    <div className="max-w-150">
      <FormWarning>
        Turning this off signs everyone out at the next request.
      </FormWarning>
    </div>
  ),
});

export const FieldErrors = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <Demo
      initialValues={{ ...VALUES, name: '', hours: 'ten' }}
      validate={() => ({ name: 'nameRequired', hours: 'idleHours' })}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo onSubmit={() => new Promise<void>(() => undefined)} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
  },
});

export const NothingChanged = meta.story({
  render: () => <Demo hasChange={() => false} />,
});
