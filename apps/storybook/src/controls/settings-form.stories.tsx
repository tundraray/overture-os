import preview from '#.storybook/preview';
import { http } from 'msw';
import { useState } from 'react';

import { CopyValue } from '@/components/copy-value';
import { adminApi } from '@/features/admin/admin-api';
import { apiError } from '@/test/api-error';
import { AdminForm, AdminTextField } from '@ui/elements/admin-form';
import { Button } from '@ui/elements/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/elements/dialog';
import { SavingSwitch } from '@ui/elements/saving-switch';
import { ShellServicesProvider } from '@ui/testing/shell-services';

type FormProps = {
  variant: 'page' | 'dialog';
  onSubmit?: () => Promise<void>;
};

function ProviderForm({ variant, onSubmit }: FormProps) {
  return (
    <AdminForm
      variant={variant}
      initialValues={{ name: 'Okta' }}
      validate={({ name }) => (name === '' ? { name: 'nameRequired' } : {})}
      onSubmit={onSubmit ?? (() => Promise.resolve())}
      submitLabel="Save"
      onCancel={() => undefined}
      logEvent="story: settings form"
    >
      {({ values, set, field }) => (
        <AdminTextField
          {...field('name')}
          label="Button name"
          value={values.name}
          onChange={(value) => set('name', value)}
          hint={`People see "Sign in with ${values.name}".`}
        />
      )}
    </AdminForm>
  );
}

function DialogForm() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add a provider</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New provider</DialogTitle>
          </DialogHeader>
          <ProviderForm variant="dialog" />
        </DialogContent>
      </Dialog>
    </>
  );
}

function SaveInPlace() {
  const [enabled, setEnabled] = useState(true);
  return (
    <SavingSwitch
      label="Enabled"
      hint="People can sign in with this provider."
      checked={enabled}
      onSave={(next) => Promise.resolve(setEnabled(next))}
      logEvent="story: settings form switch"
    />
  );
}

const meta = preview.meta({
  title: 'Components/Forms/Settings form',
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'How the forms of the admin panel are put together and saved: one column of fields with a hint under each, groups under a heading, values to copy, one error block, one main button and "Cancel".',
          '**Three variants.** A form on a page returns to its record after saving and says "Saved". A form in a dialog closes and returns focus to the button that opened it; "Cancel" and Esc close it without changes. Saving in place: a switch or a radio group saves on choice, a single field by the button under it and its hint.',
          '**The main button** is always available and fields are checked when it is pressed. Three exceptions: a form of one secret field and a form that shows a saved value wait for a change, a window that sends a message waits for text.',
          '**While saving** the button says "Saving…", fields and buttons are unavailable and a second press does nothing. A field error stands under its field, focus goes to the first such field, and the error leaves when the field changes. A refusal of the server stands above the actions, keeps what was typed and takes focus. Leaving a page with unsaved changes asks nothing.',
          '**Fields needed rarely** may fold under a disclosure row below the others: a button with `aria-expanded` that keeps focus; Enter and Space open it, folded values are kept, and a field with an error opens it by itself.',
          '**The row of a project folder** (Desktop only) is a heading, the path and "Choose folder" or "Change". The whole path is in a tooltip on hover and focus, and the path is in the Tab order; while the system window is open the button is unavailable and keeps focus; a send without a folder puts the reason under the button and moves focus to "Choose folder".',
          '**Text.** A label is a noun with a capital letter and no colon; names of a standard (Client ID, Issuer) are not translated. A hint is one sentence: what changes after saving, or where to get the value. A field error says what to fix ("Enter the address", not "Wrong value"). A field that may stay empty is marked "(optional)". A warning names a consequence and never blocks saving. An error of the server starts with "Couldn\'t save:" and gives the reason in the words of the server.',
          '**Accessibility.** The label is tied to its field; hint and error describe it (`aria-describedby`), an error makes it `aria-invalid`; the form error is an `alert`. The copy button is named "Copy: {label}" and "Copied" is announced politely. A switch has a label, a radio group is named by its heading; a refusal is announced as an `alert`, a warning of a radio group is its description, not an alert. Enter in a single-line field presses the main button.',
        ].join('\n\n'),
      },
    },
  },
});

export const PageForm = meta.story({
  render: () => <ProviderForm variant="page" />,
});

export const DialogVariant = meta.story({
  tags: ['!autodocs'],
  render: () => <DialogForm />,
});

export const SavedInPlace = meta.story({ render: () => <SaveInPlace /> });

export const ValuesToCopy = meta.story({
  render: () => (
    <div className="max-w-150">
      <CopyValue
        label="Sign-in redirect URI"
        value="https://overture-os.corp/auth/oidc/7/callback"
      />
    </div>
  ),
});

export const ServerRefusal = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put('/api/admin/appearance/settings', () =>
        apiError(502, 'DIRECTORY_DOWN', 'Okta did not answer'),
      ),
    );
  },
  render: () => (
    <ProviderForm
      variant="page"
      onSubmit={async () => {
        await adminApi.appearance.save({ theme: 'nord' });
      }}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await canvas.findByRole('alert');
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => <ProviderForm variant="page" />,
});
