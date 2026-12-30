import { Injectable } from '@nestjs/common';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';

import type {
  PushOutcome,
  PushPayload,
  WebPushKeys,
} from '@overture-os/contracts';
import type { PushSubscriptionRow } from '@overture-os/db';

/** A push service that has not answered in this time is `unreachable` (KD-7, NFR-01). */
const PUSH_TIMEOUT_MS = 5_000;

/**
 * The VAPID contact (RFC 8292): constant, on a domain reserved for examples, because the platform's public
 * address is `http://localhost` in development and the library refuses it (KD-7).
 */
const VAPID_SUBJECT = 'mailto:push@overture-os.invalid';

/** The answer the library resolves with; only its code is read. */
interface PushResponse {
  readonly statusCode: number;
}

/** The outcome of one push with the push service's answer code (`null` without an answer) and the network error's code. */
export interface SentPush {
  readonly outcome: PushOutcome;
  readonly statusCode: number | null;
  readonly errorCode: string | null;
}

/**
 * The push service's answer or the library's error as an outcome: 404 and 410 — there is no such subscription any
 * more (RFC 8030); any other refusal, a network error or the socket timeout keep the subscription.
 */
export function settledOutcome(
  settled: PromiseSettledResult<PushResponse>,
): SentPush {
  if (settled.status === 'fulfilled')
    return {
      outcome: 'sent',
      statusCode: settled.value.statusCode,
      errorCode: null,
    };
  const error: unknown = settled.reason;
  if (error instanceof WebPushError)
    return {
      outcome:
        error.statusCode === 404 || error.statusCode === 410
          ? 'gone'
          : 'unreachable',
      statusCode: error.statusCode,
      errorCode: null,
    };
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : null;
  return { outcome: 'unreachable', statusCode: null, errorCode: code };
}

/**
 * The one place that calls `web-push` (attention-push KD-7, outbound-call.md): it creates the VAPID pair and sends
 * one push with a 5-second timeout. It never throws and never logs the request — the endpoint and the keys are in
 * it; the caller logs the outcome. Tests replace this provider.
 */
@Injectable()
export class PushSender {
  generateKeys(): WebPushKeys {
    return generateVAPIDKeys();
  }

  async send({
    subscription,
    payload,
    keys,
  }: {
    subscription: Pick<PushSubscriptionRow, 'endpoint' | 'p256dh' | 'auth'>;
    payload: PushPayload;
    keys: WebPushKeys;
  }): Promise<SentPush> {
    const [settled] = await Promise.allSettled([
      sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        {
          timeout: PUSH_TIMEOUT_MS,
          vapidDetails: {
            subject: VAPID_SUBJECT,
            publicKey: keys.publicKey,
            privateKey: keys.privateKey,
          },
        },
      ),
    ]);
    return settledOutcome(settled);
  }
}
