import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import { NewProviderForm } from '@/features/admin/sign-in/new-provider-form';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

const shown = async () => {
  await screen.findByRole(
    'button',
    { name: text('admin.signIn.newProvider.create') },
    { timeout: 10_000 },
  );
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/New provider form',
  component: NewProviderForm,
  render: () => <WebShell path="/admin/sign-in/new" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A new sign-in provider: its type and the name on the button. "Google" is put into the name until the administrator types one. "Create" opens the provider’s page, where the rest is filled in.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }));
  },
});

export const Google = meta.story({ play: shown });

export const OidcWithoutName = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await shown();
    await userEvent.click(screen.getByRole('radio', { name: /OIDC/ }));

    await userEvent.click(
      screen.getByRole('button', {
        name: text('admin.signIn.newProvider.create'),
      }),
    );
  },
});
