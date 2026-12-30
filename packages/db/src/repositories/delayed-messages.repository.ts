import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';

import type { SendRefusal } from '@overture-os/contracts';

import type { Db } from '../db';
import { delayedMessages } from '../schema';

export type DelayedMessageRow = typeof delayedMessages.$inferSelect;

export type NewDelayedMessageRow = Omit<
  typeof delayedMessages.$inferInsert,
  'id' | 'refusal' | 'createdAt'
> & {
  /** Set on a message that waits for the user alone; absent on one that waits for its term. */
  readonly refusal?: SendRefusal;
};

/** By term, one term by creation (composer-context Contract Definitions, `delayed`). */
const termOrder = [
  asc(delayedMessages.sendAt),
  asc(delayedMessages.createdAt),
  asc(delayedMessages.id),
];

/**
 * Drizzle queries of `delayed_messages` (composer-context design-server.md, Data Model, KD-6). The service holds the
 * claim of a row: its first write is `hold` (due-row-pass.md).
 */
export class DelayedMessagesRepository {
  constructor(private readonly db: Db) {}

  async insert(row: NewDelayedMessageRow): Promise<DelayedMessageRow> {
    const [inserted] = await this.db.client
      .insert(delayedMessages)
      .values(row)
      .returning();
    if (inserted === undefined)
      throw new Error('delayed_messages insert returned no row');
    return inserted;
  }

  /** The claim's first write: rewrites the row onto itself and returns it as it is now; `undefined` — it is gone. */
  async hold(id: string): Promise<DelayedMessageRow | undefined> {
    const [row] = await this.db.client
      .update(delayedMessages)
      .set({ id: sql`${delayedMessages.id}` })
      .where(eq(delayedMessages.id, id))
      .returning();
    return row;
  }

  /** Rows without a refusal whose term has come, by term. */
  listDue(now: Date, limit: number): Promise<DelayedMessageRow[]> {
    return this.db.client
      .select()
      .from(delayedMessages)
      .where(
        and(isNull(delayedMessages.refusal), lte(delayedMessages.sendAt, now)),
      )
      .orderBy(...termOrder)
      .limit(limit);
  }

  /** The owner's delayed messages of the conversation, by term. */
  listOfConversation(
    conversationId: string,
    ownerId: string,
  ): Promise<DelayedMessageRow[]> {
    return this.db.client
      .select()
      .from(delayedMessages)
      .where(
        and(
          eq(delayedMessages.conversationId, conversationId),
          eq(delayedMessages.ownerId, ownerId),
        ),
      )
      .orderBy(...termOrder);
  }

  /** The nearest term of the owner's messages that still wait for theirs, one row per conversation. */
  nextTerms(
    ownerId: string,
  ): Promise<{ conversationId: string; sendAt: Date }[]> {
    return this.db.client
      .selectDistinctOn([delayedMessages.conversationId], {
        conversationId: delayedMessages.conversationId,
        sendAt: delayedMessages.sendAt,
      })
      .from(delayedMessages)
      .where(
        and(
          eq(delayedMessages.ownerId, ownerId),
          isNull(delayedMessages.refusal),
        ),
      )
      .orderBy(delayedMessages.conversationId, asc(delayedMessages.sendAt));
  }

  /** Writes the refusal on the row. */
  async refuse(id: string, refusal: SendRefusal): Promise<void> {
    await this.db.client
      .update(delayedMessages)
      .set({ refusal })
      .where(eq(delayedMessages.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.db.client
      .delete(delayedMessages)
      .where(eq(delayedMessages.id, id));
  }

  /** Deletes the owner's row of the conversation; `false` — there was none. */
  async deleteOwned(
    id: string,
    conversationId: string,
    ownerId: string,
  ): Promise<boolean> {
    const deleted = await this.db.client
      .delete(delayedMessages)
      .where(
        and(
          eq(delayedMessages.id, id),
          eq(delayedMessages.conversationId, conversationId),
          eq(delayedMessages.ownerId, ownerId),
        ),
      )
      .returning({ id: delayedMessages.id });
    return deleted.length > 0;
  }
}
