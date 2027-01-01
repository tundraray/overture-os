import preview from '#.storybook/preview';
import { http } from 'msw';
import { useState } from 'react';
import { screen } from 'storybook/test';

import { AccountDialog } from '@/features/admin/users/account-dialog';
import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { BORIS } from '../testing/people';
import { text } from '../testing/play';

function Demo() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Create account
      </Button>
      <AccountDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={() => undefined}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Account dialog',
  component: AccountDialog,
  args: {
    open: true,
    onOpenChange: () => undefined,
    onCreated: () => undefined,
  },
  render: () => <Demo />,
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'Creates a local account with its starting password. The password lives only in the open dialog: a reopened one starts empty, and the notice of success names the login and never the password. Errors stand at their fields.',
      },
    },
  },
});

const fill = async (
  userEvent: { type: (field: Element, text: string) => Promise<void> },
  values: Record<'login' | 'name' | 'email' | 'password', string>,
) => {
  for (const field of ['login', 'name', 'email', 'password'] as const) {
    await userEvent.type(
      screen.getByLabelText(text(`admin.users.account.${field}`)),
      values[field],
    );
  }
};

export const Empty = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.users.account.submit'),
      }),
    );
  },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/users', () =>
        apiError(409, 'LOGIN_TAKEN', 'Login taken'),
      ),
    );
  },
  play: async ({ userEvent }) => {
    await screen.findByRole('button', {
      name: text('admin.users.account.submit'),
    });

    await fill(userEvent, {
      login: 'boris',
      name: BORIS.name,
      email: 'boris@corp.example',
      password: 'correct horse battery',
    });

    await userEvent.click(
      screen.getByRole('button', { name: text('admin.users.account.submit') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
