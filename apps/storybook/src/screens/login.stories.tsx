import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { DesktopLogin } from '@/features/auth/desktop-login';
import { LoginForm } from '@/features/auth/login-form';
import { LoginLayout } from '@/features/auth/login-layout';

import { COMPANY_LOGIN } from './admin-data';
import { inCompany } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Login',
  component: LoginLayout,
  args: { heading: 'heading', children: <LoginForm /> },
  parameters: pageParameters(
    'The way in: with the login and password of the product or with an account the company already has.',
  ),
  ...inCompany(http.get('/api/auth/providers', () => HttpResponse.json([]))),
});

const withProviders = inCompany(
  http.get('/api/auth/providers', () =>
    HttpResponse.json([
      { id: COMPANY_LOGIN.id, type: 'oidc', name: COMPANY_LOGIN.name },
    ]),
  ),
);

export const Password = meta.story();

export const PasswordOrProvider = meta.story({
  tags: ['!autodocs'],
  ...withProviders,
});

export const DesktopApp = meta.story({
  tags: ['!autodocs'],
  args: {
    heading: 'desktop.heading',
    children: (
      <DesktopLogin
        request={{
          port: 49_152,
          state: 'a'.repeat(43),
          challenge: 'b'.repeat(43),
        }}
      />
    ),
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: NARROW,
  ...withProviders,
});
