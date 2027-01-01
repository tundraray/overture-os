import preview from '#.storybook/preview';

import { SignInSettingsForm } from '@/features/admin/sign-in/sign-in-settings-form';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { failsToLoad, neverLoads } from './data';
import { signInSettingsHandler } from './sign-in';

const settings = '/api/admin/settings/sign-in';

const meta = preview.meta({
  title: 'Blocks/Admin settings/Sign-in settings form',
  component: SignInSettingsForm,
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
        component:
          'The public address of the platform and how long a session lasts, in hours, saved together. Until an address is saved, the field holds the one the administrator opened. New limits also apply to users already signed in.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signInSettingsHandler);
  },
});

export const Filled = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const idle = await canvas.findByLabelText(
      text('admin.signIn.settings.idle'),
    );

    await userEvent.clear(idle);
    await userEvent.type(idle, '48');

    await userEvent.click(
      canvas.getByRole('button', { name: text('admin.signIn.settings.save') }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...neverLoads(settings),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...failsToLoad(settings),
});
