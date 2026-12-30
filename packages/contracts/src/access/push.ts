import { z } from 'zod';

import { LanguageSchema } from './identity';

/**
 * The browsers' push services a subscription endpoint may point at (attention-push design-server.md, Input
 * Validation): an exact host, or — when the entry starts with a dot — any host under it. The server sends to the
 * address the browser gave, so an address inside the organisation's network cannot be written.
 */
export const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
] as const;

/** Bounds of a subscription's fields: well above what browsers give, so a stored row stays small. */
const PUSH_ENDPOINT_MAX = 2048;
/** `p256dh` is a 65-byte key, 87 characters in URL-safe base64. */
const PUSH_P256DH_MAX = 128;
/** `auth` is a 16-byte secret, 22 characters in URL-safe base64. */
const PUSH_AUTH_MAX = 64;

/** Whether the endpoint is an `https:` address on the default port of a host of `PUSH_SERVICE_HOSTS`. */
function isPushServiceEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.port !== '') return false;
  return PUSH_SERVICE_HOSTS.some((host) =>
    host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host,
  );
}

/** Response of GET /api/push/key: the platform's public VAPID key, URL-safe base64. */
export const PushKeySchema = z.object({ publicKey: z.string() });
export type PushKey = z.infer<typeof PushKeySchema>;

/**
 * Body of PUT /api/push/subscription: the browser's `PushSubscription.toJSON()` — only `endpoint` and `keys` are
 * read — and the tab's interface language, the language of this device's push texts.
 */
export const PushSubscriptionBodySchema = z.object({
  endpoint: z
    .string()
    .max(PUSH_ENDPOINT_MAX)
    .refine(isPushServiceEndpoint, 'endpoint is not a push service address'),
  keys: z.object({
    p256dh: z.string().min(1).max(PUSH_P256DH_MAX),
    auth: z.string().min(1).max(PUSH_AUTH_MAX),
  }),
  language: LanguageSchema,
});
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBodySchema>;

/** Body of POST /api/push/test: the endpoint of this browser's subscription. */
export const PushTestBodySchema = z.object({ endpoint: z.string().min(1) });
export type PushTestBody = z.infer<typeof PushTestBodySchema>;

/**
 * The outcome of one push: `sent` — the push service accepted it; `gone` — there is no such subscription any
 * more; `unreachable` — another answer, a network error or no answer in time, the subscription stays.
 */
export const PushOutcomeSchema = z.enum(['sent', 'gone', 'unreachable']);
export type PushOutcome = z.infer<typeof PushOutcomeSchema>;

/** Response of POST /api/push/test. */
export const PushTestResponseSchema = z.object({ outcome: PushOutcomeSchema });
export type PushTestResponse = z.infer<typeof PushTestResponseSchema>;

/** Optional body of POST /api/auth/sign-out: with `pushEndpoint`, this browser's subscription is deleted (KD-3). */
export const SignOutBodySchema = z.object({
  pushEndpoint: z.string().min(1).optional(),
});
export type SignOutBody = z.infer<typeof SignOutBodySchema>;

/**
 * The decrypted content of a push the service worker receives: an attention event of a conversation (its id
 * replaces the previous notification of the same conversation), a notice about something with a page of its own (its
 * `path` replaces the previous notification of the same page, and a click opens it) or the test notification.
 */
export const PushPayloadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('attention'),
    threadId: z.uuid(),
    title: z.string(),
    body: z.string(),
  }),
  z.object({
    kind: z.literal('notice'),
    path: z.string(),
    title: z.string(),
    body: z.string(),
  }),
  z.object({
    kind: z.literal('test'),
    title: z.string(),
    body: z.string(),
  }),
]);
export type PushPayload = z.infer<typeof PushPayloadSchema>;
