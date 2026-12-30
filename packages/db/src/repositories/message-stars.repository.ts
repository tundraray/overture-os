import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Db } from '../db';
import {
  conversations,
  messages,
  messageStars,
  messageText,
  USER_MESSAGE_KINDS,
} from '../schema';
import { isOneOf } from '../schema/helpers';

import { isStarredText } from './starred-text';

const entry = alias(messages, 'entry');
const place = alias(conversations, 'place');

/** Queries of `message_stars` (composer-context design-server.md, KD-4). */
export class MessageStarsRepository {
  constructor(private readonly db: Db) {}

  /** Stars the entry; a second star of it changes nothing. */
  async star(conversationId: string, seq: number): Promise<void> {
    await this.db.client
      .insert(messageStars)
      .values({ conversationId, seq })
      .onConflictDoNothing();
  }

  /** Removes the stars of every message of the owner with this text, in any conversation; the number removed. */
  async unstarText(ownerId: string, text: string): Promise<number> {
    const result = await this.db.client.execute(sql`
      delete from ${messageStars}
      where (${messageStars.conversationId}, ${messageStars.seq}) in (
        select ${entry.conversationId}, ${entry.seq}
        from ${messages} ${entry}
        join ${conversations} ${place} on ${place.id} = ${entry.conversationId}
        where ${place.ownerId} = ${ownerId} and ${messageText(entry.content)} = ${text})`);
    return result.rowCount ?? 0;
  }

  /** Of these entries of the conversation, the messages whose text is starred (Invariant 5). */
  async starredSeqs(
    conversationId: string,
    ownerId: string,
    seqs: readonly number[],
  ): Promise<number[]> {
    if (seqs.length === 0) return [];
    const result = await this.db.client.execute<{ seq: number }>(sql`
      select ${entry.seq} as seq from ${messages} ${entry}
      where ${entry.conversationId} = ${conversationId}
        and ${entry.seq} in (${sql.join(
          seqs.map((seq) => sql`${seq}`),
          sql`, `,
        )})
        and ${isOneOf(entry.kind, USER_MESSAGE_KINDS)}
        and ${isStarredText(ownerId, messageText(entry.content))}
      order by ${entry.seq}`);
    return result.rows.map((row) => row.seq);
  }
}
