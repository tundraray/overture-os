import { describe, expect, it } from 'vitest';
import { WebPushError } from 'web-push';
import { settledOutcome } from './push-sender';

const refused = (statusCode: number): PromiseSettledResult<never> => ({
  status: 'rejected',
  reason: new WebPushError(
    'Received unexpected response code',
    statusCode,
    {},
    '',
    'https://fcm.googleapis.com/fcm/send/x',
  ),
});

const failed = (error: Error): PromiseSettledResult<never> => ({
  status: 'rejected',
  reason: error,
});

// KD-7, DC-3 of attention-push design-server.md: only 404 and 410 say the subscription is gone and delete it; any
// other answer, a network error or the socket timeout keep it.
// Catches: a 5xx or a timeout taken for `gone`, which would delete a live subscription.
describe('settledOutcome: the push service answer or the library error -> outcome', () => {
  it.each([
    {
      name: '201',
      settled: { status: 'fulfilled', value: { statusCode: 201 } } as const,
      outcome: 'sent',
      statusCode: 201,
    },
    { name: '404', settled: refused(404), outcome: 'gone', statusCode: 404 },
    { name: '410', settled: refused(410), outcome: 'gone', statusCode: 410 },
    {
      name: '400',
      settled: refused(400),
      outcome: 'unreachable',
      statusCode: 400,
    },
    {
      name: '403',
      settled: refused(403),
      outcome: 'unreachable',
      statusCode: 403,
    },
    {
      name: '429',
      settled: refused(429),
      outcome: 'unreachable',
      statusCode: 429,
    },
    {
      name: '500',
      settled: refused(500),
      outcome: 'unreachable',
      statusCode: 500,
    },
    {
      name: 'network error',
      settled: failed(
        Object.assign(new Error('getaddrinfo ENOTFOUND fcm.googleapis.com'), {
          code: 'ENOTFOUND',
        }),
      ),
      outcome: 'unreachable',
      statusCode: null,
    },
    {
      name: 'socket timeout',
      settled: failed(new Error('Socket timeout')),
      outcome: 'unreachable',
      statusCode: null,
    },
  ])('$name -> $outcome', ({ settled, outcome, statusCode }) => {
    expect(settledOutcome(settled)).toMatchObject({ outcome, statusCode });
  });
});
