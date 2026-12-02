import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger, rememberSecret } from '@overture-os/common';
import type {
  PushKey,
  PushOutcome,
  PushSubscriptionBody,
  WebPushKeys,
} from '@overture-os/contracts';
import { PushSubscriptionsRepository } from '@overture-os/db';
import { SettingsService } from '../settings/settings.service';
import { PushSender } from './push-sender';
import { PUSH_TEXTS } from './push-texts';

const WEB_PUSH_KEYS = 'web_push_keys';

/** The push service's address without the path: the path of an endpoint is the subscription's credential. */
function pushServiceOf(endpoint: string): string {
  return new URL(endpoint).host;
}

/**
 * Push to the employee's devices (attention-push design-server.md, C3): the platform's VAPID pair, the browsers'
 * subscriptions and the sends through `PushSender`. Every outcome is logged with the subscription's id and the push
 * service's host; the endpoint, the browser's keys and the private key never are (Security Considerations).
 */
@Injectable()
export class PushService {
  private readonly logger: Logger;

  constructor(
    private readonly settings: SettingsService,
    private readonly subscriptions: PushSubscriptionsRepository,
    private readonly sender: PushSender,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'push' });
  }

  /** GET /api/push/key: the public key; the pair is created on the first call (KD-4, DC-4). */
  async publicKey(): Promise<PushKey> {
    const { publicKey } = await this.keys();
    return { publicKey };
  }

  /** PUT /api/push/subscription: the browser's row under the employee; another employee's endpoint moves (KD-2). */
  async saveSubscription(
    userId: string,
    body: PushSubscriptionBody,
  ): Promise<void> {
    await this.subscriptions.write({
      userId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      language: body.language,
    });
    this.logger.info('push subscription saved', {
      userId,
      pushService: pushServiceOf(body.endpoint),
      language: body.language,
      outcome: 'ok',
    });
  }

  /**
   * POST /api/push/test (Flow 3): the test notification to the employee's device of this endpoint, past streams and
   * levels. Another employee's endpoint answers `gone`, as a missing one; `gone` from the push service deletes the row.
   */
  async sendTest(userId: string, endpoint: string): Promise<PushOutcome> {
    const subscription = await this.subscriptions.findOwned(userId, endpoint);
    if (subscription === undefined) {
      this.logger.info('push test not sent', {
        userId,
        outcome: 'gone',
        reason: 'no_subscription',
      });
      return 'gone';
    }
    const startedAt = Date.now();
    const sent = await this.sender.send({
      subscription,
      payload: { kind: 'test', ...PUSH_TEXTS[subscription.language].test },
      keys: await this.keys(),
    });
    if (sent.outcome === 'gone')
      await this.subscriptions.deleteById(subscription.id);
    this.logger.info('push test sent', {
      userId,
      subscriptionId: subscription.id,
      pushService: pushServiceOf(subscription.endpoint),
      outcome: sent.outcome,
      statusCode: sent.statusCode,
      errorCode: sent.errorCode,
      durationMs: Date.now() - startedAt,
    });
    return sent.outcome;
  }

  /**
   * The platform's VAPID pair. An empty pair is filled once: written over the empty value only, and the loser of a
   * race reads the winner's pair (as `IdentitySettings.publicUrlFor`). The private key goes to the process's secrets.
   */
  private async keys(): Promise<WebPushKeys> {
    const { value } = await this.settings.read(WEB_PUSH_KEYS);
    if (value.privateKey !== '') {
      rememberSecret(value.privateKey);
      return value;
    }
    const created = this.sender.generateKeys();
    rememberSecret(created.privateKey);
    if (await this.settings.replaceIf(WEB_PUSH_KEYS, value, created)) {
      this.logger.info('vapid keys created', { outcome: 'ok' });
      return created;
    }
    const { value: winner } = await this.settings.read(WEB_PUSH_KEYS);
    rememberSecret(winner.privateKey);
    return winner;
  }
}
