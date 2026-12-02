import { describe, expect, it } from 'vitest';
import { PushSubscriptionBodySchema } from './push';

// attention-push design-server.md, Security «Input Validation»: the server sends to the address the browser gave,
// so only an `https:` endpoint of a browser's push service is written.
// Catches: a host suffix compared as a substring; an `http:` endpoint or an explicit port passed; an oversized field
// written to the subscription row.
const KEYS = { p256dh: 'p256dh-key', auth: 'auth-secret' };
describe('PushSubscriptionBodySchema takes only an https endpoint of a push service', () => {
  it.each<{ endpoint: string; keys?: typeof KEYS; accepted: boolean }>([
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
    {
      endpoint: 'https://fcm.googleapis.com:8443/fcm/send/abc',
      accepted: false,
    },
    {
      endpoint: `https://fcm.googleapis.com/fcm/send/${'a'.repeat(2048)}`,
      accepted: false,
    },
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/long-p256dh',
      keys: { ...KEYS, p256dh: 'k'.repeat(129) },
      accepted: false,
    },
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/long-auth',
      keys: { ...KEYS, auth: 's'.repeat(65) },
      accepted: false,
    },
  ])('$endpoint -> $accepted', ({ endpoint, keys = KEYS, accepted }) => {
    const parsed = PushSubscriptionBodySchema.safeParse({
      endpoint,
      expirationTime: null,
      keys,
      language: 'en',
    });
    expect(parsed.success).toBe(accepted);
  });
});
