import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { pushSubscriptions } from '../schema';

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

export type NewPushSubscriptionRow = Omit<
  typeof pushSubscriptions.$inferInsert,
  'id' | 'writtenAt'
>;

/** Drizzle queries of `push_subscriptions` (attention-push design-server.md, Data Model, KD-2, KD-3). */
export class PushSubscriptionsRepository {
  constructor(private readonly db: Db) {}

  /** Writes the browser's row; an endpoint written by another employee moves to this one with the new keys. */
  async write(row: NewPushSubscriptionRow): Promise<void> {
    await this.db.client
      .insert(pushSubscriptions)
      .values(row)
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId: row.userId,
          p256dh: row.p256dh,
          auth: row.auth,
          language: row.language,
          writtenAt: sql`now()`,
        },
      });
  }

  /** The employee's row of this endpoint; another employee's endpoint is `undefined`, as a missing one. */
  async findOwned(
    userId: string,
    endpoint: string,
  ): Promise<PushSubscriptionRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, userId),
          eq(pushSubscriptions.endpoint, endpoint),
        ),
      );
    return row;
  }

  /** Every row of the employee: the devices an attention event goes to. */
  async listByUser(userId: string): Promise<PushSubscriptionRow[]> {
    return this.db.client
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
  }

  async deleteById(id: string): Promise<void> {
    await this.db.client
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.id, id));
  }

  /** Sign-out on the device: the endpoint's row, whoever owns it. */
  async deleteByEndpoint(endpoint: string): Promise<void> {
    await this.db.client
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint));
  }

  /** Disabling the account: every row of the employee. */
  async deleteByUser(userId: string): Promise<void> {
    await this.db.client
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
  }
}
