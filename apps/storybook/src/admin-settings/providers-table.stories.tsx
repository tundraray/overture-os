import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { ProvidersTable } from '@/features/admin/sign-in/providers-table';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { providersListHandler } from './sign-in';

const providers = '/api/admin/providers';

const meta = preview.meta({
  title: 'Blocks/Admin settings/Providers table',
  component: ProvidersTable,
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
        component: `The ways to sign in: login and password, which is always on and opens nothing, then the providers in the order they were added.

- The row opens the provider; its switch takes the press itself and is named "On: {provider}".
- The switch saves at once. A refused switch-on goes back, with the reason under it.
- There is no empty state: the password row is always there.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(providersListHandler);
  },
});

export const Filled = meta.story();

export const PasswordOnly = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(providers, () => HttpResponse.json([])));
  },
});

export const EnableRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.patch('/api/admin/providers/:id', () =>
        apiError(422, 'PROVIDER_INCOMPLETE', 'The provider is incomplete'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('switch', {
        name: text('admin.signIn.enabledSwitch', { name: 'Google' }),
      }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(providers, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(providers, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});
