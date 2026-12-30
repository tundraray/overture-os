import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';

import { render, screen, server } from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';
import { Toaster } from '../../toaster';

import { PasswordSection } from './password-section';

const CURRENT = 'old-password-123';
const NEXT = 'new-password-456';

type Row = {
  name: string;
  status: number;
  reason?: string;
  /** Visible text after the answer. */
  text: string;
  /** The field that carries the error; none on success. */
  invalidField?: 'Current password' | 'New password';
};

// AC-33.3, AC-33.4, MC-35: success clears both fields with «Password changed»; each server reason lands on its own field.
const ROWS: Row[] = [
  { name: '204', status: 204, text: 'Password changed' },
  {
    name: '400 wrong_current_password',
    status: 400,
    reason: 'wrong_current_password',
    text: 'Wrong current password',
    invalidField: 'Current password',
  },
  {
    name: '400 weak_password',
    status: 400,
    reason: 'weak_password',
    text: 'Password must be 12 to 256 characters',
    invalidField: 'New password',
  },
];

describe('«Password» section follows hasPassword, clears the fields on success and shows the server reason on the right field', () => {
  afterEach(() => {
    // sonner keeps its toasts in a module store: one row's toast must not reach the next row.
    toast.dismiss();
  });

  it('is absent without a password (AC-33.3: only a local account)', () => {
    render(<PasswordSection hasPassword={false} />);

    expect(
      screen.queryByRole('heading', { name: 'Password' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });

  it.each(ROWS)('$name', async ({ status, reason, text, invalidField }) => {
    let sent: unknown;
    server.use(
      http.post('/api/auth/password/change', async ({ request }) => {
        sent = await request.json();
        return status === 204
          ? new HttpResponse(null, { status: 204 })
          : HttpResponse.json(
              {
                statusCode: 400,
                message: 'Validation failed',
                errorCode: 'VALIDATION_FAILED',
                reason,
              },
              { status: 400 },
            );
      }),
    );
    const user = userEvent.setup();
    render(
      <TestAppPlatform>
        <PasswordSection hasPassword />
        <Toaster />
      </TestAppPlatform>,
    );

    await user.type(screen.getByLabelText('Current password'), CURRENT);
    await user.type(screen.getByLabelText('New password'), NEXT);
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(sent).toEqual({ currentPassword: CURRENT, newPassword: NEXT });
    const current = screen.getByLabelText('Current password');
    const next = screen.getByLabelText('New password');
    if (invalidField === undefined) {
      expect(current).toHaveValue('');
      expect(next).toHaveValue('');
      return;
    }
    const [wrong, right] =
      invalidField === 'Current password' ? [current, next] : [next, current];
    expect(wrong).toHaveAttribute('aria-invalid', 'true');
    expect(wrong).toHaveAccessibleDescription(text);
    expect(right).toHaveAttribute('aria-invalid', 'false');
  });
});
