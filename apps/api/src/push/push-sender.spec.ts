import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendNotification, WebPushError } from 'web-push';

import { PushSender } from './push-sender';

vi.mock('web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('web-push')>()),
  sendNotification: vi.fn(),
}));

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/x';

const refused = (statusCode: number): WebPushError =>
  new WebPushError(
    'Received unexpected response code',
    statusCode,
    {},
    '',
    ENDPOINT,
  );

const send = () =>
  new PushSender().send({
    subscription: { endpoint: ENDPOINT, p256dh: 'p256dh', auth: 'auth' },
    payload: {} as Parameters<PushSender['send']>[0]['payload'],
    keys: { publicKey: 'public', privateKey: 'private' },
  });

afterEach(() => {
  vi.mocked(sendNotification).mockReset();
});

// Catches: a subscription dropped on a passing failure, or kept though the push service no longer has it.
describe('the answer of the push service decides the outcome of a push', () => {
  it('201 -> sent', async () => {
    vi.mocked(sendNotification).mockResolvedValue({
      statusCode: 201,
      body: '',
      headers: {},
    });

    expect(await send()).toEqual({
      outcome: 'sent',
      statusCode: 201,
      errorCode: null,
    });
  });

  it.each([
    ['404', refused(404), 'gone', 404, null],
    ['410', refused(410), 'gone', 410, null],
    ['500', refused(500), 'unreachable', 500, null],
    [
      'a network error',
      Object.assign(new Error('getaddrinfo ENOTFOUND fcm.googleapis.com'), {
        code: 'ENOTFOUND',
      }),
      'unreachable',
      null,
      'ENOTFOUND',
    ],
  ])('%s', async (_case, error, outcome, statusCode, errorCode) => {
    vi.mocked(sendNotification).mockRejectedValue(error);

    expect(await send()).toEqual({ outcome, statusCode, errorCode });
  });
});
