import { render, screen } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ProviderButtonList } from '@overture-os/contracts';
import { server } from '@/test/msw-server';
import { LoginForm, type LoginFormProps } from './login-form';

const API = 'http://api.test';
const GOOGLE_ID = '11111111-1111-4111-8111-111111111111';
const OKTA_ID = '22222222-2222-4222-8222-222222222222';
const PROVIDERS: ProviderButtonList = [
  { id: GOOGLE_ID, name: 'Google', type: 'google' },
  { id: OKTA_ID, name: 'Okta', type: 'oidc' },
];

function serveProviders(list: ProviderButtonList): void {
  server.use(
    http.get(`${API}/api/auth/providers`, () => HttpResponse.json(list)),
  );
}

describe('login page: form only without providers, divider and buttons with them, one reason for any bad credential with the password cleared, and the reason of the query shown above the form', () => {
  it('shows only the form without providers (AC-01.1, AC-32.3)', async () => {
    serveProviders([]);
    render(<LoginForm />);

    expect(
      await screen.findByRole('button', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Forgot your password? Contact your Overture OS administrator.',
      ),
    ).toBeInTheDocument();
    // Wait for the provider request to settle before asserting the absence of its buttons.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('or')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it.each([
    { next: '/chat/abc?x=1', expectedNext: '/chat/abc?x=1' },
    { next: '//evil.example', expectedNext: '/' },
    { next: 'https://evil.example', expectedNext: '/' },
    { next: '/\t/evil.example', expectedNext: '/' },
    { next: '/\n/evil.example', expectedNext: '/' },
  ])(
    'adds the divider and one button per provider in answer order, next $next → $expectedNext',
    async ({ next, expectedNext }) => {
      serveProviders(PROVIDERS);
      render(<LoginForm next={next} />);

      const links = await screen.findAllByRole('link');
      expect(screen.getByText('or')).toBeInTheDocument();
      expect(links.map((link) => link.textContent)).toEqual([
        'Sign in with Google',
        'Sign in with Okta',
      ]);
      const query = new URLSearchParams({ next: expectedNext }).toString();
      expect(links[0]).toHaveAttribute(
        'href',
        `/api/auth/sign-in/${GOOGLE_ID}?${query}`,
      );
    },
  );

  it('gives one reason for a bad credential, keeps the login, clears the password and focuses it (AC-01.3)', async () => {
    serveProviders([]);
    server.use(
      http.post(`${API}/api/auth/password`, () =>
        HttpResponse.json(
          {
            statusCode: 401,
            message: 'Invalid credentials',
            errorCode: 'INVALID_CREDENTIALS',
          },
          { status: 401 },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText('Login'), 'anya');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Wrong login or password.',
    );
    expect(screen.getByLabelText('Login')).toHaveValue('anya');
    const password = screen.getByLabelText('Password');
    expect(password).toHaveValue('');
    expect(password).toHaveFocus();
  });

  it('stops an empty field with a field error and sends no request', async () => {
    serveProviders([]);
    let signInRequests = 0;
    server.use(
      http.post(`${API}/api/auth/password`, () => {
        signInRequests += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText('Login'), 'anya');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(signInRequests).toBe(0);
  });

  it.each<{ query: LoginFormProps; text: string }>([
    {
      query: { reason: 'expired' },
      text: 'Your session has ended. Sign in again.',
    },
    { query: { reason: 'signed_out' }, text: 'You signed out of Overture OS.' },
    {
      query: { reason: 'disabled' },
      text: 'Your account is disabled. Contact your Overture OS administrator.',
    },
    {
      query: { error: 'cancelled', provider: GOOGLE_ID },
      text: 'Sign-in cancelled. Try again.',
    },
    {
      query: { error: 'failed', provider: OKTA_ID },
      text: "Couldn't sign in with Okta. Try again or contact your Overture OS administrator.",
    },
    {
      query: { error: 'no_email', provider: GOOGLE_ID },
      text: "Google didn't share your email, so you can't sign in. Sign in another way or contact your Overture OS administrator.",
    },
    {
      query: { error: 'account_disabled', provider: GOOGLE_ID },
      text: 'Your account is disabled. Contact your Overture OS administrator.',
    },
    {
      query: { error: 'provider_unavailable' },
      text: "Couldn't sign in. Try again or contact your Overture OS administrator.",
    },
  ])(
    'shows the reason of the query $query above the form',
    async ({ query, text }) => {
      serveProviders(PROVIDERS);
      render(<LoginForm {...query} />);

      expect(await screen.findByText(text)).toBeInTheDocument();
    },
  );
});
