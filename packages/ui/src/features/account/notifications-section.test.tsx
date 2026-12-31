import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { currentUser } from '@overture-os/contracts/testing';

import { Toaster } from '../../elements/toaster';
import type { AppPlatform } from '../../lib/app-platform';
import type { NotificationPermissionState } from '../../lib/shell/notifications';
import { ShellServicesContext } from '../../lib/shell/shell-services';
import {
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';

import { NotificationsSection } from './notifications-section';

/** The section of a person who gets all events; in a browser, with the permission the browser has given. */
function renderSection({
  permission = 'default',
  overrides,
}: {
  permission?: NotificationPermissionState;
  overrides?: Partial<AppPlatform>;
}) {
  const services = createTestShellServices();
  services.notifications.setState({ permission });

  services.currentUser.setState({
    user: currentUser({ notificationLevel: 'all' }),
  });

  render(
    <TestAppPlatform overrides={overrides}>
      <ShellServicesContext.Provider value={services}>
        <NotificationsSection currentUser={services.currentUser} />
        <Toaster />
      </ShellServicesContext.Provider>
    </TestAppPlatform>,
  );

  return services;
}

const enableButton = () =>
  screen.queryByRole('button', { name: 'Turn on notifications' });

describe('NotificationsSection', () => {
  // Catches: a button that stays after a grant or where the browser cannot be asked; a section that hides the reason for
  //   "unavailable"; an insecure page reported as "not asked" (the request there throws).
  it.each<{
    permission: NotificationPermissionState;
    line: RegExp;
    button: boolean;
  }>([
    {
      permission: 'default',
      line: /doesn't show Overture OS notifications yet/,
      button: true,
    },
    { permission: 'denied', line: /blocked notifications/, button: false },
    {
      permission: 'insecure',
      line: /only on a secure \(https\) address/,
      button: false,
    },
    {
      permission: 'unsupported',
      line: /This browser doesn't show notifications/,
      button: false,
    },
  ])(
    '$permission — the section states the reason; the button exists only while the browser was not asked',
    ({ permission, line, button }) => {
      renderSection({ permission });

      expect(screen.getByText(line)).toBeInTheDocument();
      expect(enableButton() !== null).toBe(button);
      // The level belongs to the user: the group works in every browser state.
      expect(screen.getByRole('radio', { name: /All events/ })).toBeChecked();
    },
  );

  // Catches: a permission request fired on render (browsers hide or block it); a refusal that leaves the button and says nothing.
  it('the browser is asked only by the button; its refusal is told and shows the «blocked» line', async () => {
    const user = userEvent.setup();
    const { notifications } = renderSection({ permission: 'default' });

    const ask = vi.spyOn(notifications, 'ask').mockImplementation(async () => {
      notifications.setState({ permission: 'denied' });
      return 'denied';
    });

    const button = enableButton();
    if (button === null) throw new Error('no enable button');

    expect(ask).not.toHaveBeenCalled();
    await user.click(button);

    expect(
      await screen.findByText(/The browser didn't allow notifications/),
    ).toBeInTheDocument();

    expect(screen.getByText(/blocked notifications/)).toBeInTheDocument();
    expect(enableButton()).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  // Catches: a refused test shown as sent; a section about the browser in an app that shows its notifications itself.
  it.each([
    {
      name: 'the app shows it',
      show: () => Promise.resolve(),
      role: 'status',
      text: /^Sent to Windows\./,
    },
    {
      name: 'the app refuses it',
      show: () => Promise.reject(new Error('refused')),
      role: 'alert',
      text: /^Couldn't send the notification\./,
    },
  ])(
    'the test in an app with its own notifications: $name',
    async ({ show, role, text }) => {
      const shown = vi.fn(show);
      const user = userEvent.setup();

      renderSection({
        overrides: {
          canEnableNotifications: false,
          notifications: {
            permission: () => 'granted',
            show: shown,
            close: () => undefined,
            onClick: () => () => undefined,
          },
        },
      });

      expect(enableButton()).toBeNull();

      await user.click(
        screen.getByRole('button', { name: 'Send test notification' }),
      );

      expect(await screen.findByRole(role)).toHaveTextContent(text);

      expect(shown).toHaveBeenCalledWith({
        key: '/account#notifications',
        title: 'Overture OS',
        body: 'Test notification: everything works on this device.',
      });
    },
  );

  // Catches: CurrentUser not updated after 204 (the hook keeps using the old default until a reload); a level shown as chosen
  //   while the PUT failed; a PUT with the wrong body (the server would reject it with 400).
  it.each([
    {
      name: 'the server saves the level',
      status: 204,
      checked: /Decisions and failures/,
      level: 'decisions_and_failures',
      alert: false,
    },
    {
      name: 'the server refuses the level',
      status: 500,
      checked: /All events/,
      level: 'all',
      alert: true,
    },
  ])(
    '$name — the checked level and CurrentUser follow the answer',
    async ({ status, checked, level, alert }) => {
      const bodies: unknown[] = [];

      server.use(
        http.put('/api/auth/me/notification-level', async ({ request }) => {
          bodies.push(await request.json());
          return new HttpResponse(null, { status });
        }),
      );

      const user = userEvent.setup();
      const services = renderSection({ permission: 'granted' });

      await user.click(
        screen.getByRole('radio', { name: /Decisions and failures/ }),
      );

      await waitFor(() =>
        expect(screen.queryByRole('alert') !== null).toBe(alert),
      );

      if (alert) {
        expect(screen.getByRole('alert')).toHaveTextContent(
          "Couldn't save: try again.",
        );
      }

      await waitFor(() =>
        expect(services.currentUser.getState().user?.notificationLevel).toBe(
          level,
        ),
      );

      expect(screen.getByRole('radio', { name: checked })).toBeChecked();
      expect(bodies).toEqual([{ level: 'decisions_and_failures' }]);
    },
  );
});
