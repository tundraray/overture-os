import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { screen } from 'storybook/test';

import { adminRecordPath } from '@overture-os/client';

import { ProviderPage } from '@/features/admin/sign-in/provider-page';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

import { GOOGLE, OKTA, signInHandlers } from './sign-in';

const provider = '/api/admin/providers/:id';

const shown = async () => {
  await screen.findByRole(
    'button',
    { name: text('admin.signIn.provider.save') },
    { timeout: 10_000 },
  );
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/Provider page',
  component: ProviderPage,
  args: { id: OKTA },
  render: ({ id }) => <WebShell path={adminRecordPath('sign-in', id)} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `One sign-in provider: its switch, the name on the button, its settings and the values to copy into the app at the provider.

- The type never changes and is shown as text.
- The switch saves at once; the fields save by "Save". An empty field leaves the stored value as it is.
- The client secret is write-only: typing replaces it.
- A Google provider warns that anyone with a Google account gets in.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...signInHandlers);
  },
});

export const Oidc = meta.story({ play: shown });

export const Google = meta.story({
  tags: ['!autodocs'],
  args: { id: GOOGLE },
  play: shown,
});

export const SaveRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.patch(provider, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
  play: async ({ userEvent }) => {
    await shown();

    await userEvent.click(
      screen.getByRole('button', { name: text('admin.signIn.provider.save') }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(provider, () => delay('infinite')));
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(provider, () =>
        apiError(404, 'PROVIDER_NOT_FOUND', 'Provider not found'),
      ),
    );
  },
});

export const NoPublicAddress = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(provider, () =>
        apiError(422, 'PUBLIC_URL_REQUIRED', 'The public address is not set'),
      ),
    );
  },
});
