import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PushOutcome } from '@overture-os/contracts';
// After the harness: it mocks next/navigation, which the hook's module graph loads.
import { threadList } from '@overture-os/contracts/testing';
import { useDocumentTitle } from '@overture-os/ui';

import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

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
  it.each([
    {
      name: 'already granted: the shell connects on opening',
      permission: 'granted' as const,
    },
    {
      name: 'not asked: "Turn on notifications" connects',
      permission: 'default' as const,
    },
  ])('$name', async ({ permission }) => {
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
    'x, DC-6, DC-7: the test answers $test -> a $role and the device line',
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

  it.each([
    {
      name: 'a subscribed browser',
      push: true,
      body: { pushEndpoint: ENDPOINT },
    },
    { name: 'a browser without push', push: false, body: null },
  ])('sign-out from $name', async ({ push, body }) => {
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
  ])('a click on $name', async ({ message, path }) => {
    const { worker } = setBrowser({ permission: 'granted' });
    useApi();
    const view = renderWithRuntime({ pathname: '/' });
    await screen.findByRole('link', { name: 'Chats' });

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

  it('x, DC-10, DC-11: the title and the icon follow one count, 99+ over 99, nothing at zero or outside the shell', async () => {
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
    expect(iconWithDot()).not.toBeNull();
    expect(reads).toBe(1);

    awaiting = 120;
    view.live.emit('change', { threadId: 'x', kind: 'state' });
    await waitFor(() =>
      expect(document.title).toBe('(99+) New chat — Overture OS'),
    );

    awaiting = 0;
    view.live.emit('change', { threadId: 'x', kind: 'state' });
    await waitFor(() => expect(document.title).toBe('New chat — Overture OS'));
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
