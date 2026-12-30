import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger, rememberSecret } from '@overture-os/common';
import {
  assistantNameOf,
  ConversationOperations,
  type RootSession,
} from '@overture-os/agents';
import {
  ASSISTANT_TASK_TYPE,
  type Language,
  levelAllows,
  levelAllowsNotice,
  NotificationLevelSchema,
  type AttentionEvent,
  type Notice,
  type PushKey,
  type PushOutcome,
  type PushPayload,
  type PushSubscriptionBody,
  type WebPushKeys,
} from '@overture-os/contracts';
import {
  type IdentityUserRow,
  IdentityUsersRepository,
  PushSubscriptionsRepository,
  type PushSubscriptionRow,
} from '@overture-os/db';
import type { ApiTexts } from '../i18n/en';
import { ASSISTANT_NAMES, TEXTS } from '../i18n/texts';
import { SettingsService } from '../settings/settings.service';
import { PushSender } from './push-sender';

const WEB_PUSH_KEYS = 'web_push_keys';

/** An attention event of a conversation, as the live signal carries it. */
interface Attention {
  readonly threadId: string;
  readonly event: AttentionEvent;
}

/** The record of a push: its message, the user and what the push is about, by ids, kinds and addresses only. */
interface PushLog {
  readonly message: string;
  readonly userId: string;
  readonly threadId?: string;
  readonly event?: AttentionEvent;
  readonly kind?: Notice['kind'];
  readonly path?: string;
}

/** The title and body of a notice in the language of `texts`; a kind without its branch fails the type check. */
function noticeTexts(
  notice: Notice,
  texts: ApiTexts['push'],
): { title: string; body: string } {
  switch (notice.kind) {
    case 'schedule_refused': {
      const { lead, reasons } = texts.scheduleRefused;
      return { title: notice.name, body: `${lead} ${reasons[notice.refusal]}` };
    }
    case 'mcp_connection': {
      const { server, event, schedules, moreSchedules } = notice;
      const { title, body } = texts.mcpConnection[event];
      return {
        title: title(server),
        body:
          schedules.length === 0
            ? body
            : `${body}\n${texts.mcpConnection.schedules(schedules, moreSchedules)}`,
      };
    }
  }
}

/** What a push calls the conversation: the assistant's by its name, another by its title. */
function conversationName(
  root: RootSession,
  { assistantName }: IdentityUserRow,
  language: Language,
): string {
  if (root.type === ASSISTANT_TASK_TYPE)
    return assistantNameOf({ assistantName, language }, ASSISTANT_NAMES);
  return root.title === '' ? TEXTS[language].push.untitled : root.title;
}

/** The push service's address without the path: the path of an endpoint is the subscription's credential. */
function pushServiceOf(endpoint: string): string {
  return new URL(endpoint).host;
}

/**
 * Push to the user's devices (attention-push design-server.md, C3): the platform's VAPID pair, the browsers'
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
    private readonly users: IdentityUsersRepository,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'push' });
  }

  /** GET /api/push/key: the public key; the pair is created on the first call (KD-4, DC-4). */
  async publicKey(): Promise<PushKey> {
    const { publicKey } = await this.keys();
    return { publicKey };
  }

  /** PUT /api/push/subscription: the browser's row under the user; another user's endpoint moves (KD-2). */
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
   * POST /api/push/test (Flow 3): the test notification to the user's device of this endpoint, past streams and
   * levels. Another user's endpoint answers `gone`, as a missing one; `gone` from the push service deletes the row.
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
    return this.deliver({
      subscription,
      payload: { kind: 'test', ...TEXTS[subscription.language].push.test },
      keys: await this.keys(),
      log: { message: 'push test sent', userId },
    });
  }

  /**
   * An attention event of an owner without streams (KD-1, Flow 1): started and not awaited, so a slow push service
   * holds nothing of the live hub. A failure is logged here in full and goes no further.
   */
  sendAttention(ownerId: string, attention: Attention): void {
    this.deliverAttention(ownerId, attention).catch((error: unknown) => {
      this.logger.error('push attention failed', {
        ownerId,
        threadId: attention.threadId,
        event: attention.event,
        error,
      });
    });
  }

  /**
   * The order of design-server.md C3, stopping at the first "no": the owner's subscriptions, the conversation
   * (`root` finds no deleted or foreign one), `levelAllows` by the conversation's and the user's level. Then the
   * payload in each subscription's language goes to all devices at once.
   */
  private async deliverAttention(
    ownerId: string,
    { threadId, event }: Attention,
  ): Promise<void> {
    const skipped = (reason: string): void =>
      this.logger.info('push attention not sent', {
        ownerId,
        threadId,
        event,
        reason,
      });
    const subscriptions = await this.subscriptions.listByUser(ownerId);
    if (subscriptions.length === 0) return skipped('no_subscription');
    const root = await this.conversationOps.root(threadId, ownerId);
    if (root === undefined) return skipped('no_conversation');
    const user = await this.users.findById(ownerId);
    if (user === undefined) return skipped('no_user');
    if (
      !levelAllows({
        threadLevel: root.notificationLevel,
        userLevel: NotificationLevelSchema.parse(user.notificationLevel),
        event,
      })
    )
      return skipped('level');
    await this.deliverToAll({
      subscriptions,
      payloadOf: (language) => ({
        kind: 'attention',
        threadId,
        title: conversationName(root, user, language),
        body: TEXTS[language].push.event[event],
      }),
      log: { message: 'push attention sent', userId: ownerId, threadId, event },
    });
  }

  /** A notice to an owner without streams: started and not awaited, as an attention event. */
  sendNotice(ownerId: string, notice: Notice): void {
    this.deliverNotice(ownerId, notice).catch((error: unknown) => {
      this.logger.error('push notice failed', {
        ownerId,
        kind: notice.kind,
        path: notice.path,
        error,
      });
    });
  }

  /**
   * Stops at the first "no": the owner's subscriptions, the user's row, the user's own level.
   */
  private async deliverNotice(ownerId: string, notice: Notice): Promise<void> {
    const { kind, path } = notice;
    const skipped = (reason: string): void =>
      this.logger.info('push notice not sent', { ownerId, kind, path, reason });
    const subscriptions = await this.subscriptions.listByUser(ownerId);
    if (subscriptions.length === 0) return skipped('no_subscription');
    const user = await this.users.findById(ownerId);
    if (user === undefined) return skipped('no_user');
    if (
      !levelAllowsNotice(NotificationLevelSchema.parse(user.notificationLevel))
    )
      return skipped('level');
    await this.deliverToAll({
      subscriptions,
      payloadOf: (language) => ({
        kind: 'notice',
        path,
        ...noticeTexts(notice, TEXTS[language].push),
      }),
      log: { message: 'push notice sent', userId: ownerId, kind, path },
    });
  }

  /** One push to all the user's devices at once, its payload in the language of each subscription. */
  private async deliverToAll({
    subscriptions,
    payloadOf,
    log,
  }: {
    subscriptions: readonly PushSubscriptionRow[];
    payloadOf: (language: Language) => PushPayload;
    log: PushLog;
  }): Promise<void> {
    const keys = await this.keys();
    await Promise.all(
      subscriptions.map((subscription) =>
        this.deliver({
          subscription,
          payload: payloadOf(subscription.language),
          keys,
          log,
        }),
      ),
    );
  }

  /**
   * One push through `PushSender`: `gone` deletes the row, and the outcome is logged with the subscription's id and
   * the push service's host, never the endpoint (outbound-call.md: the caller logs).
   */
  private async deliver({
    subscription,
    payload,
    keys,
    log: { message, ...fields },
  }: {
    subscription: PushSubscriptionRow;
    payload: PushPayload;
    keys: WebPushKeys;
    log: PushLog;
  }): Promise<PushOutcome> {
    const startedAt = Date.now();
    const sent = await this.sender.send({ subscription, payload, keys });
    if (sent.outcome === 'gone')
      await this.subscriptions.deleteById(subscription.id);
    this.logger.info(message, {
      ...fields,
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
