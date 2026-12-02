import {
  PushKeySchema,
  PushTestResponseSchema,
  type PushOutcome,
  type PushSubscriptionBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

/** The platform's public key the browser subscribes under, URL-safe base64. */
async function key(): Promise<string> {
  const { publicKey } = await apiRequest({
    path: '/api/push/key',
    schema: PushKeySchema,
  });
  return publicKey;
}

/** Writes this browser's subscription under the signed-in employee, with the language of its push texts. */
async function saveSubscription(body: PushSubscriptionBody): Promise<void> {
  await apiRequest({ path: '/api/push/subscription', method: 'PUT', body });
}

/** Sends the test notification to this browser's subscription. */
async function sendTest(endpoint: string): Promise<PushOutcome> {
  const { outcome } = await apiRequest({
    path: '/api/push/test',
    method: 'POST',
    body: { endpoint },
    schema: PushTestResponseSchema,
  });
  return outcome;
}

/** The device's push routes (attention-push design-server.md, Contract Definitions). */
export const pushApi = { key, saveSubscription, sendTest };
export type PushApi = typeof pushApi;
