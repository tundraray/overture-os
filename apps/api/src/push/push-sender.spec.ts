import { createECDH, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PushSender } from './push-sender';

const sender = new PushSender();
const keys = sender.generateKeys();
const browser = createECDH('prime256v1');

const send = () =>
  sender.send({
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      p256dh: browser.generateKeys('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
    payload: {} as Parameters<PushSender['send']>[0]['payload'],
    keys,
  });

/** Replaces the network: the request ends with the status code of the push service or with a network error. */
function pushServiceAnswers(answer: number | Error): void {
  vi.spyOn(https, 'request').mockImplementation(((
    _options: unknown,
    onResponse: (response: Readable) => void,
  ) => {
    const request = new EventEmitter();

    return Object.assign(request, {
      write: () => true,
      end: () => {
        if (answer instanceof Error) {
          request.emit('error', answer);
          return;
        }

        onResponse(
          Object.assign(Readable.from([]), { statusCode: answer, headers: {} }),
        );
      },
    });
  }) as unknown as typeof https.request);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// Catches: a subscription dropped on a passing failure, or kept though the push service no longer has it.
describe('the answer of the push service decides the outcome of a push', () => {
  it.each([
    ['201 -> sent', 201, 'sent', 201, null],
    ['404', 404, 'gone', 404, null],
    ['410', 410, 'gone', 410, null],
    ['500', 500, 'unreachable', 500, null],
    [
      'a network error',
      Object.assign(new Error('getaddrinfo ENOTFOUND fcm.googleapis.com'), {
        code: 'ENOTFOUND',
      }),
      'unreachable',
      null,
      'ENOTFOUND',
    ],
  ])('%s', async (_case, answer, outcome, statusCode, errorCode) => {
    pushServiceAnswers(answer);

    expect(await send()).toEqual({ outcome, statusCode, errorCode });
  });
});
