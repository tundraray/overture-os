import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { screen } from 'storybook/test';

import { DesktopLogin } from '@/features/auth/desktop-login';
import { apiError } from '@/test/api-error';
import { LoginFrame } from '@ui/elements/login-frame';
import { text } from '../testing/play';

const request = {
  port: 49_152,
  state: 'a'.repeat(43),
  challenge: 'b'.repeat(43),
};

const meta = preview.meta({
  title: 'Blocks/Sign-in/Desktop login',
  component: DesktopLogin,
  args: { request },
  decorators: [
    (Story) => (
      <LoginFrame className="min-h-svh" heading="Sign in to Overture Desktop">
        <Story />
      </LoginFrame>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The browser confirms which account the desktop app signs in as. Without a session it goes to the sign-in page and back. The checking and the changed account are announced as a status, a failure as an alert. An account that changed in the browser meanwhile is read again and confirmed anew.',
      },
    },
  },
});

export const Confirm = meta.story();

export const CheckingAccount = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/auth/me', () => delay('infinite')));
  },
});

export const AccountChanged = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/auth/desktop/authorize', () =>
        apiError(409, 'ACCOUNT_CHANGED', 'The account changed'),
      ),
    );
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('login.desktop.confirm'),
      }),
    );
  },
});

export const Returning = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.post('/api/auth/desktop/authorize', () => delay('infinite')));
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('login.desktop.confirm'),
      }),
    );
  },
});

export const BrokenRequest = meta.story({
  tags: ['!autodocs'],
  args: { request: null },
});
