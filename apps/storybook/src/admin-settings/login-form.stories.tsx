import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { LoginForm } from '@/features/auth/login-form';
import { apiError } from '@/test/api-error';
import { LoginFrame } from '@ui/elements/login-frame';
import { text } from '../testing/play';

const OKTA = fixtureId(501);

const providers = http.get('/api/auth/providers', () =>
  HttpResponse.json([
    { id: OKTA, type: 'oidc', name: 'Okta' },
    { id: fixtureId(502), type: 'google', name: 'Google' },
  ]),
);

type Played = {
  userEvent: {
    type: (element: Element, text: string) => Promise<void>;
    click: (element: Element) => Promise<void>;
  };
};

const signIn = async ({ userEvent }: Played) => {
  await userEvent.type(
    await screen.findByLabelText(text('login.loginLabel')),
    'anna',
  );

  await userEvent.type(
    screen.getByLabelText(text('login.passwordLabel')),
    'not the password',
  );

  await userEvent.click(
    screen.getByRole('button', { name: text('login.submit') }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Sign-in/Login form',
  component: LoginForm,
  decorators: [
    (Story) => (
      <LoginFrame className="min-h-svh" heading="Sign in to Overture OS">
        <Story />
      </LoginFrame>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The sign-in card: why the user is here, login and password, and a button for each provider.

- The reason is above the form: a failure is an alert in the danger colour, "You signed out" and "Your session has ended" are a quiet status.
- A wrong login and a wrong password read the same. A disabled account is named only after a right password.
- "Sign in" with an empty field puts the error under it and focus into the first empty one.
- A refused password clears the password and moves focus to it.
- While signing in, or leaving to a provider, every control is disabled.
- A provider list that cannot be read leaves the password form only.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(providers);
  },
});

export const WithProviders = meta.story();

export const PasswordOnly = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/auth/providers', () => HttpResponse.json([])));
  },
});

export const SessionEnded = meta.story({ args: { reason: 'expired' } });

export const SignedOut = meta.story({ args: { reason: 'signed_out' } });

export const AccountDisabled = meta.story({ args: { reason: 'disabled' } });

export const Cancelled = meta.story({ args: { error: 'cancelled' } });

export const ProviderFailed = meta.story({
  args: { error: 'failed', provider: OKTA },
});

export const ProviderUnavailable = meta.story({
  args: { error: 'provider_unavailable' },
});

export const NoEmail = meta.story({
  args: { error: 'no_email', provider: OKTA },
});

export const NoEmailUnknownProvider = meta.story({
  args: { error: 'no_email' },
});

export const AccountDisabledAtProvider = meta.story({
  args: { error: 'account_disabled' },
});

export const EmptyFields = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', { name: text('login.submit') }),
    );
  },
});

export const WrongPassword = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/auth/password', () =>
        apiError(401, 'INVALID_CREDENTIALS', 'Wrong login or password'),
      ),
    );
  },
  play: signIn,
});

export const SigningIn = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.post('/api/auth/password', () => delay('infinite')));
  },
  play: signIn,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  args: { reason: 'expired' },
  globals: { viewport: { value: 'mobile2' } },
});
