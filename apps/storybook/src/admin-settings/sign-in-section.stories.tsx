import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import { SignInSection } from '@/features/admin/sign-in/sign-in-section';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { signInHandlers } from './sign-in';

const shown = async () => {
  await screen.findByRole('link', { name: 'Okta' }, { timeout: 10_000 });
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/Sign-in section',
  component: SignInSection,
  args: { page: { kind: 'list' } },
  render: () => <WebShell path="/admin/sign-in" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'How users sign in: the methods and the sign-in settings. "Add provider" opens the new-provider form, a row opens the provider’s page; both are addresses of their own.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...signInHandlers);
  },
});

export const Filled = meta.story({ play: shown });

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: shown,
});
