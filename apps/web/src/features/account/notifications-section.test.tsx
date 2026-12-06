// live-feed / web - the «Notifications» section on «My access» (RTL + MSW, as language-section.test.tsx).
// Design Doc: docs/features/live-feed/design-web.md (FR-08, FR-10, KD-5, "How the part shows errors"). UXRD: docs/features/live-feed/uxrd.md (LF-04, MC-3, MC-5, MC-6).
// Generated: 2026-11-28 | Part: web | Test type: Component (provenAt: unit); the stub `Notification` and `window.isSecureContext` are set by the test
//
// Not tested: the exact wording of MC-4 (translation files, lint checks key parity), the offer LF-03 and its cookie (a
// cookie write of one line; the offer is driven by the same permission store, proven by the first test), that a browser's
// permission dialog opens.

import { render, screen, waitFor } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { Toaster } from '@/components/ui/sonner';
import { createShellServices } from '@/features/shell/create-shell-services';
import { currentUser } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { NotificationsSection } from './notifications-section';

const API = 'http://api.test';

type Browser = {
  secure: boolean;
  /** The browser's `Notification.permission`; null — the browser has no notifications. */
  permission: NotificationPermission | null;
  /** What the browser answers when asked. */
  answer?: NotificationPermission;
};

/** Puts the browser in a state and returns the spy of its permission request. */
function setBrowser({ secure, permission, answer = 'granted' }: Browser) {
  Object.defineProperty(window, 'isSecureContext', {
    configurable: true,
    value: secure,
  });
  const stub = {
    permission: permission ?? 'default',
    requestPermission: vi.fn(async () => {
      stub.permission = answer;
      return answer;
    }),
  };
  if (permission === null) Reflect.deleteProperty(window, 'Notification');
  else vi.stubGlobal('Notification', stub);
  return stub.requestPermission;
}

/** The section over services built in the browser state set before the call (the store reads it at creation). */
function renderSection() {
  const services = createShellServices();
  services.currentUser.setState({
    user: currentUser({ notificationLevel: 'all' }),
  });
  render(
    <ShellServicesContext.Provider value={services}>
      <NotificationsSection currentUser={services.currentUser} />
      <Toaster />
    </ShellServicesContext.Provider>,
  );
  return services;
}

const enableButton = () =>
  screen.queryByRole('button', { name: 'Turn on notifications' });

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('NotificationsSection (LF-04)', () => {
  // AC: AC-08.5 "Given the browser blocked notifications or the page is not open over HTTPS…, then the employee sees that notifications are unavailable and why, and the rest of the screen works."
  // Catches: a button that stays after a grant or where the browser cannot be asked; a section that hides the reason for
  //   "unavailable"; an insecure page reported as "not asked" (the request there throws).
  it.each<Browser & { name: string; line: RegExp; button: boolean }>([
    {
      name: 'not asked',
      secure: true,
      permission: 'default',
      line: /doesn't show Overture OS notifications yet/,
      button: true,
    },
    {
      // attention-push DC-4: jsdom has no push, so a grant shows MC-4.
      name: 'granted in a browser without push',
      secure: true,
      permission: 'granted',
      line: /can't show them when the tab is closed/,
      button: false,
    },
    {
      name: 'denied',
      secure: true,
      permission: 'denied',
      line: /blocked notifications/,
      button: false,
    },
    {
      name: 'a page without https',
      secure: false,
      permission: 'default',
      line: /only on a secure \(https\) address/,
      button: false,
    },
    {
      name: 'a browser without notifications',
      secure: true,
      permission: null,
      line: /This browser doesn't show notifications/,
      button: false,
    },
  ])(
    'AC-08.5: $name — the section states the reason; the button exists only while the browser was not asked',
    ({ line, button, ...browser }) => {
      setBrowser(browser);
      renderSection();

      expect(screen.getByText(line)).toBeInTheDocument();
      expect(enableButton() !== null).toBe(button);
      // The level belongs to the employee: the group works in every browser state.
      expect(screen.getByRole('radio', { name: /All events/ })).toBeChecked();
    },
  );

  // AC: AC-08.1 "…the browser asks for permission only after the employee's own action in Overture OS, not when the page opens."
  // Catches: a permission request fired on render (browsers hide or block it); a refusal that leaves the button and says nothing.
  it('AC-08.1: the browser is asked only by the button; its refusal shows MC-3 and the «blocked» line', async () => {
    const requestPermission = setBrowser({
      secure: true,
      permission: 'default',
      answer: 'denied',
    });
    const user = userEvent.setup();
    renderSection();
    expect(requestPermission).not.toHaveBeenCalled();

    const button = enableButton();
    if (button === null) throw new Error('no enable button');
    await user.click(button);

    expect(
      await screen.findByText(/The browser didn't allow notifications/),
    ).toBeInTheDocument();
    expect(screen.getByText(/blocked notifications/)).toBeInTheDocument();
    expect(enableButton()).toBeNull();
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  // AC: AC-10.1 "Given the default level «all events»…" (the default level the employee sets)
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
    'AC-10.1: $name — the checked level and CurrentUser follow the answer',
    async ({ status, checked, level, alert }) => {
      setBrowser({ secure: true, permission: 'granted' });
      const bodies: unknown[] = [];
      server.use(
        http.put(
          `${API}/api/auth/me/notification-level`,
          async ({ request }) => {
            bodies.push(await request.json());
            return new HttpResponse(null, { status });
          },
        ),
      );
      const user = userEvent.setup();
      const services = renderSection();

      await user.click(
        screen.getByRole('radio', { name: /Decisions and failures/ }),
      );

      await waitFor(() =>
        expect(screen.queryByRole('alert') !== null).toBe(alert),
      );
      if (alert)
        expect(screen.getByRole('alert')).toHaveTextContent(
          "Couldn't save: try again.",
        );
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
