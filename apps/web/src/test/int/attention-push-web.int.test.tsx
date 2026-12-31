import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

// After the harness: it mocks next/navigation, which the hook's module graph loads.
import { threadList } from '@overture-os/contracts/testing';

import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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
 * The shell's reads plus the push routes. Returns the bodies of the subscription writes and of the sign-outs, in
 * order.
 */
function useApi() {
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

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('attention-push web', () => {
  it('not asked: "Turn on notifications" connects', async () => {
    const user = userEvent.setup();
    const browser = setBrowser({ permission: 'default' });
    const { written } = useApi();
    renderWithRuntime({ pathname: '/account' });
    const notifications = await section();
    expect(written).toEqual([]);

    await user.click(
      within(notifications).getByRole('button', {
        name: 'Turn on notifications',
      }),
    );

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
    expect(test).toHaveFocus();
  });

  it.each([
    {
      name: 'a subscribed browser',
      push: true,
      body: { pushEndpoint: ENDPOINT },
    },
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
  });
});

async function openUserMenu(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /^User menu/ }));
}
