import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ProviderButtonList } from '@overture-os/contracts';

import { TestIntlProvider } from '@/test/intl';
import { server } from '@/test/msw-server';
import { render, screen } from '@/test/render';

import { LoginForm } from './login-form';

const API = 'http://api.test';
const GOOGLE_ID = '11111111-1111-4111-8111-111111111111';
const OKTA_ID = '22222222-2222-4222-8222-222222222222';

const PROVIDERS: ProviderButtonList = [
  { id: GOOGLE_ID, name: 'Google' },
  { id: OKTA_ID, name: 'Okta' },
];

function serveProviders(list: ProviderButtonList): void {
  server.use(
    http.get(`${API}/api/auth/providers`, () => HttpResponse.json(list)),
  );
}

describe('login page: provider buttons beside the form, one reason for any bad credential with the password cleared', () => {
  it('keeps credentials out of the URL before the login form becomes interactive', () => {
    const page = document.createElement('div');

    page.innerHTML = renderToString(
      <TestIntlProvider>
        <LoginForm />
      </TestIntlProvider>,
    );

    expect(page.querySelector('form')?.method).toBe('post');
    expect(page.querySelector('#login')).toBeDisabled();
    expect(page.querySelector('#password')).toBeDisabled();
    expect(page.querySelector('button[type="submit"]')).toBeDisabled();
  });

  it.each([{ next: '//evil.example', expectedNext: '/' }])(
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

  it('gives one reason for a bad credential, keeps the login, clears the password and focuses it', async () => {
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
});
