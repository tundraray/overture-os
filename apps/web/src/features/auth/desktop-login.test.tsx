import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import { currentUser, fixtureId } from '@overture-os/contracts/testing';

import { server } from '@/test/msw-server';
import { render, screen } from '@/test/render';

import { DesktopLogin } from './desktop-login';

it('asks for confirmation again when the browser switches accounts and stays on the page if refused', async () => {
  const login = {
    port: 49152,
    state: 'a'.repeat(43),
    challenge: 'b'.repeat(43),
  };

  const first = currentUser();

  const second = currentUser({
    id: fixtureId(2),
    name: 'Paul Smith',
    email: 'paul@corp.example',
  });

  let signedIn = first;
  let submitted: unknown;

  server.use(
    http.get('/api/auth/me', () => HttpResponse.json(signedIn)),
    http.post('/api/auth/desktop/authorize', async ({ request }) => {
      submitted = await request.json();

      if (signedIn === first) {
        signedIn = second;
        return HttpResponse.json(
          {
            statusCode: 409,
            errorCode: 'ACCOUNT_CHANGED',
            message: 'Signed-in account changed',
          },
          { status: 409 },
        );
      }

      return new HttpResponse(null, { status: 401 });
    }),
  );

  const user = userEvent.setup();
  render(<DesktopLogin request={login} />);

  const confirm = () =>
    user.click(
      screen.getByRole('button', { name: 'Continue with this account' }),
    );

  expect(await screen.findByText(first.email)).toBeInTheDocument();
  expect(submitted).toBeUndefined();
  await confirm();
  expect(await screen.findByText(second.email)).toBeInTheDocument();
  expect(screen.queryByText(first.email)).not.toBeInTheDocument();
  expect(submitted).toEqual({ ...login, confirmedUserId: first.id });
  await confirm();

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Couldn’t confirm your account.',
  );

  expect(submitted).toEqual({ ...login, confirmedUserId: second.id });
});
