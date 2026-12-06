// attention-push / web Integration Test - Design Doc: docs/features/attention-push/design-web.md (KD-2 .. KD-7, Flows 1, 2, 4); UXRD AP-01, AP-02,
//   AP-05, MC-1 .. MC-8.
// File: attention-push-web.int.test.tsx
// Generated: 2026-12-03 | Budget Used: 5/5 integration, 0/2 E2E (delivery to a device, the service worker script, the tab icon's dot and the
//   installed app need a real browser: the part's browser check and the owner's check, plan Phase 1-4 Operational Verification)
// Test Type: Integration (Vitest + RTL + MSW, jsdom, the real shell over its services)
//
// Harness: renderWithRuntime from '@/test/render-with-runtime' (ChatShell, next/navigation mocked, test live source), MSW from '@/test/msw-server'.
// Mock boundary: the network (MSW), the live event source, next/navigation and the browser's push surface - `Notification`,
//   `navigator.serviceWorker` (an EventTarget, so a test posts the service worker's click message) and `PushManager` - which jsdom lacks.
//   Real: the `notifications` and `awaitingCount` stores, `PushConnection`, the "Notifications" section, the user menu, the title hook.
//
// Proven elsewhere and not repeated here:
// - unit `notifications-store.test.ts`: the connection steps (another key -> resubscribe, a refused write -> not connected, the language change,
//   the check on return to the tab) and the device state after each test outcome; `device-line.test.ts`: which AP-01 line each browser shows;
//   `use-attention-notifications.test.tsx`: when the tab shows its own notification.
// - API `attention-push-server.int.e2e-spec.ts`: what the server does with the subscription, the test send and the sign-out body.
// - not automated here: "Turn on" in the offer LF-03 and in a conversation's submenu - they call the same `useEnableNotifications` and the device
//   connects by `PushConnection` on the permission turning `granted`, whichever control asked (row 2 of WEB-1 proves that path).

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { PushOutcome } from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { threadList } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
// After the harness: it mocks next/navigation, which the hook's module graph loads.
import { useDocumentTitle } from '@/hooks/use-document-title';

const SERVER_KEY = Buffer.from('server-public-key').toString('base64url');
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/this-browser';

/** The browser's push surface jsdom lacks: notifications in a permission state and, with `push`, a service worker that holds one subscription. */
function setBrowser({
  permission,
  push = true,
}: {
  permission: NotificationPermission;
  push?: boolean;
}) {
  Object.defineProperty(window, 'isSecureContext', {
    configurable: true,
    value: true,
  });
  const notification = {
    permission,
    requestPermission: vi.fn(async () => {
      notification.permission = 'granted';
      return 'granted' as const;
    }),
  };
  vi.stubGlobal('Notification', notification);
  if (!push) return { worker: undefined, subscribed: () => false };

  let subscription: object | null = null;
  const subscribeUnder = (key: string) => {
    const bytes = Buffer.from(key, 'base64url');
    const own = {
      endpoint: ENDPOINT,
      options: {
        applicationServerKey: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      },
      toJSON: () => ({
        endpoint: ENDPOINT,
        keys: { p256dh: 'browser-p256dh', auth: 'browser-auth' },
      }),
      unsubscribe: async () => {
        subscription = null;
        return true;
      },
    };
    subscription = own;
    return own;
  };
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async ({
        applicationServerKey,
      }: {
        applicationServerKey: string;
      }) => subscribeUnder(applicationServerKey),
    },
    getNotifications: async () => [],
  };
  const worker = Object.assign(new EventTarget(), {
    register: async () => registration,
    ready: Promise.resolve(registration),
    getRegistration: async () => registration,
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: worker,
  });
  vi.stubGlobal('PushManager', class {});
  return { worker, subscribed: () => subscription !== null };
}

/** A request's JSON body; null without one. */
async function bodyOf(request: Request): Promise<unknown> {
  const text = await request.text();
  return text === '' ? null : JSON.parse(text);
}

/**
 * The shell's reads plus the push routes; the test send answers `outcome`, or 500 when it is `error`. Returns the bodies of the subscription
 * writes and of the sign-outs, in order.
 */
function useApi({ test = 'sent' }: { test?: PushOutcome | 'error' } = {}) {
  const written: unknown[] = [];
  const signOuts: unknown[] = [];
  server.use(
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get('/api/push/key', () =>
      HttpResponse.json({ publicKey: SERVER_KEY }),
    ),
    http.put('/api/push/subscription', async ({ request }) => {
      written.push(await bodyOf(request));
      return new HttpResponse(null, { status: 204 });
    }),
    http.post('/api/push/test', () =>
      test === 'error'
        ? HttpResponse.json(
            { statusCode: 500, message: 'boom' },
            { status: 500 },
          )
        : HttpResponse.json({ outcome: test }),
    ),
    http.post('/api/auth/sign-out', async ({ request }) => {
      signOuts.push(await bodyOf(request));
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { written, signOuts };
}

const section = () => screen.findByRole('region', { name: 'Notifications' });

const CONNECTED =
  'This device gets notifications even when Overture OS tabs are closed.';
const NOT_CONNECTED =
  'This device gets notifications only while an Overture OS tab is open.';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('attention-push web', () => {
  // AC: AC-03.1, AC-03.2, DC-1, DC-5, Flow 1. With notifications granted the shell connects the device on opening, with no action; a grant from
  //   "Turn on notifications" connects it the same way, and focus waits on the test button.
  // Catches: (1) no subscription written when notifications were already allowed (push never works for an employee who allowed them before);
  //   (2) a grant from the section that does not connect the device; (3) the subscription written without the interface language or keys.
  it.each([
    {
      name: 'already granted: the shell connects on opening',
      permission: 'granted' as const,
    },
    {
      name: 'not asked: "Turn on notifications" connects',
      permission: 'default' as const,
    },
  ])('WEB-1 AC-03.1, AC-03.2, DC-5: $name', async ({ permission }) => {
    const user = userEvent.setup();
    const browser = setBrowser({ permission });
    const { written } = useApi();
    renderWithRuntime({ pathname: '/account' });
    const notifications = await section();

    if (permission === 'default') {
      expect(written).toEqual([]);
      await user.click(
        within(notifications).getByRole('button', {
          name: 'Turn on notifications',
        }),
      );
    }

    expect(await within(notifications).findByText(CONNECTED)).toBeVisible();
    expect(written).toEqual([
      {
        endpoint: ENDPOINT,
        keys: { p256dh: 'browser-p256dh', auth: 'browser-auth' },
        language: 'en',
      },
    ]);
    expect(browser.subscribed()).toBe(true);
    const test = within(notifications).getByRole('button', {
      name: 'Send test notification',
    });
    expect(test).not.toHaveAttribute('aria-disabled', 'true');
    if (permission === 'default') expect(test).toHaveFocus();
  });

  // AC: AC-04.1 .. AC-04.4, DC-6, DC-7, UXRD AP-01, AP-02, MC-5, MC-6. The result line of the test button by the server's outcome, and the device
  //   line after it.
  // Catches: (1) `gone` leaving "connected" and no "Connect again" (the employee believes the device works); (2) `unreachable` or a failed request
  //   disconnecting the device; (3) a failure shown as a polite status instead of an alert, or a success as an alert; (4) a failed request
  //   showing nothing.
  it.each([
    {
      test: 'sent' as const,
      role: 'status',
      result:
        "Sent to this device. If the notification didn't appear, check that browser notifications are allowed in your system settings.",
      device: CONNECTED,
    },
    {
      test: 'gone' as const,
      role: 'alert',
      result:
        'Not delivered: this device no longer gets notifications when tabs are closed. Connect it again.',
      device: NOT_CONNECTED,
    },
    {
      test: 'unreachable' as const,
      role: 'alert',
      result:
        "Not delivered: the Overture OS server can't reach the browser's notification service. Tell your administrator.",
      device: CONNECTED,
    },
    {
      test: 'error' as const,
      role: 'alert',
      result:
        "Not delivered: the Overture OS server can't reach the browser's notification service. Tell your administrator.",
      device: CONNECTED,
    },
  ])(
    'WEB-2 AC-04.x, DC-6, DC-7: the test answers $test -> a $role and the device line',
    async ({ test, role, result, device }) => {
      const user = userEvent.setup();
      const browser = setBrowser({ permission: 'granted' });
      useApi({ test });
      renderWithRuntime({ pathname: '/account' });
      const notifications = await section();
      await within(notifications).findByText(CONNECTED);

      await user.click(
        within(notifications).getByRole('button', {
          name: 'Send test notification',
        }),
      );

      expect(await within(notifications).findByRole(role)).toHaveTextContent(
        result,
      );
      expect(within(notifications).getByText(device)).toBeVisible();
      expect(
        within(notifications).queryByRole('button', {
          name: 'Connect again',
        }) !== null,
      ).toBe(device === NOT_CONNECTED);
      expect(browser.subscribed()).toBe(device === CONNECTED);
    },
  );

  // AC: AC-06.1 (server), KD-7, Flow 4. "Sign out" sends this browser's endpoint, so the server deletes its subscription; without push nothing is sent.
  // Catches: (1) sign-out without the endpoint (the next employee in this browser gets the former one's notifications); (2) a body sent from a
  //   browser without push, or the sign-out failing there.
  it.each([
    {
      name: 'a subscribed browser',
      push: true,
      body: { pushEndpoint: ENDPOINT },
    },
    { name: 'a browser without push', push: false, body: null },
  ])('WEB-3 KD-7: sign-out from $name', async ({ push, body }) => {
    const user = userEvent.setup();
    setBrowser({ permission: 'granted', push });
    const { signOuts } = useApi();
    const view = renderWithRuntime({ pathname: '/account' });
    if (push) await within(await section()).findByText(CONNECTED);

    await openUserMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    await waitFor(() => expect(view.assign).toHaveBeenCalled());
    expect(signOuts).toEqual([body]);
  });

  // AC: AC-05.1, DC-8, KD-3. A click on a push reaches the tab as the service worker's message: `test` opens "My access" with focus on the section's
  //   heading, `attention` opens the conversation.
  // Catches: (1) a click on the test notification that leaves the employee where he was; (2) focus not on the section; (3) a push of a conversation
  //   that does not open it.
  it.each([
    {
      name: 'the test notification',
      message: { kind: 'test' },
      path: '/account#notifications',
    },
    {
      name: 'an attention push',
      message: {
        kind: 'attention',
        threadId: '5f1d8a52-0c55-4c43-9a8e-9b1b8f2d4e11',
      },
      path: '/chat/5f1d8a52-0c55-4c43-9a8e-9b1b8f2d4e11',
    },
  ])('WEB-4 DC-8: a click on $name', async ({ message, path }) => {
    const { worker } = setBrowser({ permission: 'granted' });
    useApi();
    const view = renderWithRuntime({ pathname: '/' });
    await screen.findByRole('link', { name: 'Agents' });

    worker?.dispatchEvent(new MessageEvent('message', { data: message }));

    await waitFor(() => expect(view.router.push).toHaveBeenCalledWith(path));
    if (message.kind !== 'test') return;
    // The navigation Next performs for that push: the address with its hash, then the route
    window.history.replaceState(null, '', path);
    view.setPathname('/account');
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Notifications' }),
      ).toHaveFocus(),
    );
  });

  // AC: AC-07.1 .. AC-07.4, DC-10, DC-11, UXRD AP-05, AP-06, MC-8. One read of the waiting decisions feeds the title prefix, the "Agents" badge
  //   and the tab icon with the dot; a conversation's state change re-reads it; zero and a page outside the shell have no prefix.
  // Catches: (1) the title and the badge disagreeing (two reads or two rules); (2) over 99 shown as a raw number in the title; (3) a prefix left at
  //   zero; (4) a title that does not follow the stream; (5) the title hook failing or prefixing outside the shell.
  it('WEB-5 AC-07.x, DC-10, DC-11: the title, the badge and the icon show one count, 99+ over 99, nothing at zero or outside the shell', async () => {
    let awaiting = 2;
    let reads = 0;
    useApi();
    server.use(
      http.get('/api/agents/awaiting', () => {
        reads += 1;
        return HttpResponse.json({ count: awaiting });
      }),
    );
    const iconWithDot = () =>
      document.head.querySelector(
        'link[rel="icon"][href="/icon-attention.svg"]',
      );
    const view = renderWithRuntime({ pathname: '/' });

    await waitFor(() =>
      expect(document.title).toBe('(2) New chat — Overture OS'),
    );
    expect(
      screen.getByRole('link', { name: 'Agents, decisions waiting: 2' }),
    ).toHaveTextContent('2');
    expect(iconWithDot()).not.toBeNull();
    expect(reads).toBe(1);

    awaiting = 120;
    view.live.emit('change', { threadId: 'x', kind: 'state' });
    await waitFor(() =>
      expect(document.title).toBe('(99+) New chat — Overture OS'),
    );
    expect(
      screen.getByRole('link', { name: 'Agents, decisions waiting: 120' }),
    ).toHaveTextContent('99+');

    awaiting = 0;
    view.live.emit('change', { threadId: 'x', kind: 'state' });
    await waitFor(() => expect(document.title).toBe('New chat — Overture OS'));
    expect(screen.getByRole('link', { name: 'Agents' })).toBeVisible();
    expect(iconWithDot()).toBeNull();

    // Outside the shell (the sign-in page) the hook has no count and no prefix
    awaiting = 5;
    view.unmount();
    render(<TitleOutsideShell />);
    await waitFor(() => expect(document.title).toBe('Sign in — Overture OS'));
  });
});

function TitleOutsideShell() {
  useDocumentTitle('Sign in — Overture OS');
  return null;
}

async function openUserMenu(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /^User menu/ }));
}
