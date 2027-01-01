import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { LoginForm } from '@/features/auth/login-form';
import { LoginLayout } from '@/features/auth/login-layout';

const meta = preview.meta({
  title: 'Blocks/Sign-in/Login layout',
  component: LoginLayout,
  args: { heading: 'heading', children: <LoginForm /> },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The page of the sign-in addresses, outside the shell: one card in the middle under its heading. The tab is titled "Sign in".',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/auth/providers', () => HttpResponse.json([])));
  },
});

export const SignIn = meta.story();

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
