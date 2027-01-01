import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { screen } from 'storybook/test';

import { ResetPasswordDialog } from '@/features/admin/users/reset-password-dialog';
import { Button } from '@ui/elements/button';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { BORIS } from '../testing/people';
import { text } from '../testing/play';

function Demo() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Reset password
      </Button>
      <ResetPasswordDialog
        open={open}
        onOpenChange={setOpen}
        user={BORIS}
        track={async (request) => {
          await request();
        }}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Reset password dialog',
  component: ResetPasswordDialog,
  args: {
    open: true,
    onOpenChange: () => undefined,
    user: BORIS,
    track: () => Promise.resolve(),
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
          'Sets a new password of a local account; the title names the user. The password lives only in the open dialog: a reopened one starts empty.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      http.put(
        '/api/admin/users/:id/password',
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
  },
});

export const Empty = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.users.reset.submit'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
