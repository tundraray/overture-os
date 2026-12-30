// attention-push / web - the device's connection to push in the `notifications` store (DD KD-2, Flow 1, State Transitions).
// Unit: the browser's `navigator.serviceWorker` and `PushManager` are fakes set by the test; MSW answers /api/push/key,
// PUT /api/push/subscription and POST /api/push/test. The service worker script itself is checked in the browser.

import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PushOutcome } from '@overture-os/contracts';
import type { NotificationPermissionState } from '@overture-os/ui';

import { pushApi } from '@/features/shell/notifications/push-api';
import { createNotificationsStore } from '@/lib/shell/notifications-store';
import { server } from '@/test/msw-server';

const API = 'http://api.test';
const SERVER_KEY = Buffer.from('server-key-now').toString('base64url');
const OLD_KEY = Buffer.from('server-key-before').toString('base64url');

type FakeSubscription = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer };
  toJSON: () => PushSubscriptionJSON;
  unsubscribe: () => Promise<boolean>;
};

/** One browser: a registration whose push manager holds at most one subscription. */
function fakeBrowser(existingKey: string | null) {
  let made = 0;
  let subscription: FakeSubscription | null = null;
  const subscribeUnder = (key: string): FakeSubscription => {
    made += 1;
    const bytes = Buffer.from(key, 'base64url');
    const own: FakeSubscription = {
      endpoint: `https://fcm.googleapis.com/fcm/send/device-${made}`,
      options: {
        applicationServerKey: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      },
      toJSON: () => ({
        endpoint: own.endpoint,
        keys: { p256dh: `p256dh-${made}`, auth: `auth-${made}` },
      }),
      unsubscribe: async () => {
        if (subscription === own) subscription = null;
        return true;
      },
    };
    subscription = own;
    return own;
  };
  if (existingKey !== null) subscribeUnder(existingKey);

  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async ({
        applicationServerKey,
      }: {
        applicationServerKey: string;
      }) => subscribeUnder(applicationServerKey),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted' });
  Object.defineProperty(window, 'isSecureContext', {
    configurable: true,
    value: true,
  });
  return {
    subscription: () => subscription,
    dropSubscription: async () => {
      await subscription?.unsubscribe();
    },
  };
}

/**
 * The server: the key it hands out and every subscription body written, answering `status` to writes; the test send
 * answers `test` (an outcome, or 500).
 */
function fakeServer() {
  const written: { endpoint: string; language: string }[] = [];
  const answer: { status: number; test: PushOutcome | 500 } = {
    status: 204,
    test: 'sent',
  };
  server.use(
    http.post(`${API}/api/push/test`, () =>
      answer.test === 500
        ? HttpResponse.json(
            { statusCode: 500, errorCode: 'INTERNAL' },
            { status: 500 },
          )
        : HttpResponse.json({ outcome: answer.test }),
    ),
    http.get(`${API}/api/push/key`, () =>
      HttpResponse.json({ publicKey: SERVER_KEY }),
    ),
    http.put(`${API}/api/push/subscription`, async ({ request }) => {
      const body = (await request.json()) as {
        endpoint: string;
        language: string;
      };
      written.push({ endpoint: body.endpoint, language: body.language });
      return answer.status === 204
        ? new HttpResponse(null, { status: 204 })
        : HttpResponse.json(
            { statusCode: answer.status, errorCode: 'VALIDATION_FAILED' },
            { status: answer.status },
          );
    }),
  );
  return { written, answer };
}

type Context = {
  store: ReturnType<typeof createNotificationsStore>;
  browser: ReturnType<typeof fakeBrowser>;
  api: ReturnType<typeof fakeServer>;
};

const ROWS: readonly {
  name: string;
  /** The key of the subscription the browser already holds; null — none. */
  browserKey: string | null;
  /** What the action resolves with: the test send's outcome, nothing for the others. */
  run: (context: Context) => Promise<unknown>;
  result?: PushOutcome;
  device: 'connected' | 'failed';
  /** The browser still holds a subscription. */
  subscribed: boolean;
  /** Endpoint and language of each subscription written, in order. */
  written: { endpoint: string; language: string }[];
}[] = [
  {
    name: 'granted, no subscription -> subscribed and written with the language',
    browserKey: null,
    run: ({ store }) => store.connect('ru'),
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'ru',
      },
    ],
  },
  {
    name: 'the write answers 400 -> not connected',
    browserKey: null,
    run: async ({ store, api }) => {
      api.answer.status = 400;
      await store.connect('en');
    },
    device: 'failed',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'subscription under another key -> resubscribed, the new endpoint written',
    browserKey: OLD_KEY,
    run: ({ store }) => store.connect('en'),
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-2',
        language: 'en',
      },
    ],
  },
  {
    name: 'subscription under the same key -> kept and written',
    browserKey: SERVER_KEY,
    run: ({ store }) => store.connect('en'),
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'back on the tab, the browser lost the subscription -> not connected',
    browserKey: null,
    run: async ({ store, browser }) => {
      await store.connect('en');
      await browser.dropSubscription();
      await store.refresh();
    },
    device: 'failed',
    subscribed: false,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'not connected and the browser holds a subscription -> connected again',
    browserKey: null,
    run: async ({ store, api }) => {
      api.answer.status = 400;
      await store.connect('en');
      api.answer.status = 204;
      await store.refresh();
    },
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'the interface language changes -> written again in the new language',
    browserKey: null,
    run: async ({ store }) => {
      await store.connect('en');
      await store.connect('ru');
    },
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'ru',
      },
    ],
  },
  {
    name: 'test answers gone -> not connected, the browser unsubscribed',
    browserKey: null,
    run: async ({ store, api }) => {
      await store.connect('en');
      api.answer.test = 'gone';
      return store.sendTest();
    },
    result: 'gone',
    device: 'failed',
    subscribed: false,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'test answers unreachable -> still connected',
    browserKey: null,
    run: async ({ store, api }) => {
      await store.connect('en');
      api.answer.test = 'unreachable';
      return store.sendTest();
    },
    result: 'unreachable',
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'the test request fails -> unreachable, still connected',
    browserKey: null,
    run: async ({ store, api }) => {
      await store.connect('en');
      api.answer.test = 500;
      return store.sendTest();
    },
    result: 'unreachable',
    device: 'connected',
    subscribed: true,
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('notifications store: device connection (attention-push KD-2)', () => {
  // AC: AC-03.1, AC-03.3, AC-04.3, AC-04.4; DC-1 (language), DC-2 (another key), DC-3 (a failed step), DC-6 (gone),
  //   DC-7 (unreachable, a failed request); DD State Transitions.
  // Catches: a refused write left as "connected"; an old subscription written under the new key; a language change
  //   that does not rewrite the subscription; a tab that keeps "connected" after another tab dropped the subscription;
  //   `gone` that leaves "connected" or the browser subscribed; `unreachable` or a failed request that disconnects.
  it.each(ROWS)(
    '$name',
    async ({ browserKey, run, result, device, subscribed, written }) => {
      const browser = fakeBrowser(browserKey);
      const api = fakeServer();
      const store = createNotificationsStore({
        logger: { info: vi.fn(), error: vi.fn() },
        push: pushApi,
      });

      const resolved = await run({ store, browser, api });

      expect(resolved).toBe(result);
      expect(store.getState().device).toBe(device);
      expect(browser.subscription() !== null).toBe(subscribed);
      expect(api.written).toEqual(written);
    },
  );
});

describe('the notifications the browser allows', () => {
  // Catches: a page without https read as "not asked", where the request throws; a browser without notifications read
  //   as one that can be asked; a refusal read as "not asked".
  it.each<{
    name: string;
    secure: boolean;
    /** The browser's own answer; null — it has no notifications. */
    browser: NotificationPermission | null;
    permission: NotificationPermissionState;
  }>([
    {
      name: 'not asked',
      secure: true,
      browser: 'default',
      permission: 'default',
    },
    { name: 'denied', secure: true, browser: 'denied', permission: 'denied' },
    {
      name: 'a page without https',
      secure: false,
      browser: 'default',
      permission: 'insecure',
    },
    {
      name: 'a browser without notifications',
      secure: true,
      browser: null,
      permission: 'unsupported',
    },
  ])('$name', ({ secure, browser, permission }) => {
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: secure,
    });
    if (browser === null) Reflect.deleteProperty(window, 'Notification');
    else vi.stubGlobal('Notification', { permission: browser });

    const store = createNotificationsStore({
      logger: { info: vi.fn(), error: vi.fn() },
      push: pushApi,
    });

    expect(store.getState().permission).toBe(permission);
  });
});
