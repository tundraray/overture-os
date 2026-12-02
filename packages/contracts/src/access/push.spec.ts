import { describe, expect, it } from 'vitest';
import { PushSubscriptionBodySchema } from './push';

// attention-push design-server.md, Security «Input Validation»: the server sends to the address the browser gave,
// so only an `https:` endpoint of a browser's push service is written.
// Catches: a host suffix compared as a substring; an `http:` endpoint passed.
describe('PushSubscriptionBodySchema takes only an https endpoint of a push service', () => {
  it.each([
    { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', accepted: true },
    {
      endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc',
      accepted: true,
    },
    { endpoint: 'https://web.push.apple.com/abc', accepted: true },
    {
      endpoint: 'https://wns2-db5p.notify.windows.com/w/?token=abc',
      accepted: true,
    },
    { endpoint: 'http://fcm.googleapis.com/fcm/send/abc', accepted: false },
    { endpoint: 'https://fcm.googleapis.com.evil.example/x', accepted: false },
    { endpoint: 'https://evilpush.apple.com/x', accepted: false },
    { endpoint: 'https://localhost/x', accepted: false },
    { endpoint: 'https://10.0.0.5/x', accepted: false },
    { endpoint: 'not a url', accepted: false },
  ])('$endpoint -> $accepted', ({ endpoint, accepted }) => {
    const parsed = PushSubscriptionBodySchema.safeParse({
      endpoint,
      expirationTime: null,
      keys: { p256dh: 'p256dh-key', auth: 'auth-secret' },
      language: 'en',
    });
    expect(parsed.success).toBe(accepted);
  });
});
