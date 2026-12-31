import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { ThemeId } from '@overture-os/contracts';
import { currentUser } from '@overture-os/contracts/testing';

import { ShellServicesContext } from '../../lib/shell/shell-services';
import {
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';

import { ThemeSection } from './theme-section';

type Row = {
  name: string;
  status: number;
  checked: string;
  /** The themes the app was painted in, in order. */
  painted: ThemeId[];
  stored: ThemeId | null;
  alert: boolean;
};

// The check follows the profile («Same as organization» while the own theme is empty); a choice paints the app at once
// and reaches the store once saved; a refused one returns the app and the check to the saved theme and says so.
describe('ThemeSection', () => {
  it.each<Row>([
    {
      name: 'the server saves Nord',
      status: 204,
      checked: 'Nord',
      painted: ['nord'],
      stored: 'nord',
      alert: false,
    },
    {
      name: 'the server refuses Nord',
      status: 500,
      checked: 'Same as organization',
      painted: ['nord', 'petrol'],
      stored: null,
      alert: true,
    },
  ])('$name', async ({ status, checked, painted, stored, alert }) => {
    server.use(
      http.put('/api/auth/me/theme', () => new HttpResponse(null, { status })),
    );

    const applyTheme = vi.fn();
    const services = createTestShellServices();

    services.currentUser.setState({
      user: currentUser({ theme: null, organizationTheme: 'petrol' }),
    });

    const user = userEvent.setup();

    render(
      <TestAppPlatform overrides={{ applyTheme }}>
        <ShellServicesContext.Provider value={services}>
          <ThemeSection currentUser={services.currentUser} />
        </ShellServicesContext.Provider>
      </TestAppPlatform>,
    );

    expect(
      screen.getByRole('radio', { name: 'Same as organization' }),
    ).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'Nord' }));

    if (alert) {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't save the theme: try again.",
      );
    } else {
      await waitFor(() =>
        expect(services.currentUser.getState().user?.theme).toBe('nord'),
      );
    }

    expect(screen.getByRole('radio', { name: checked })).toBeChecked();
    expect(applyTheme.mock.calls.flat()).toEqual(painted);
    expect(services.currentUser.getState().user?.theme).toBe(stored);
  });
});
