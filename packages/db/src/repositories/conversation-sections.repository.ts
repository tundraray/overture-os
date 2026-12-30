import { and, asc, eq, sql } from 'drizzle-orm';

import type { Db } from '../db';
import { conversationSections } from '../schema';

/** A section as its owner reads it. */
export interface SectionRow {
  readonly id: string;
  readonly name: string;
}

const SECTION_COLUMNS = {
  id: conversationSections.id,
  name: conversationSections.name,
};

const owned = (sectionId: string, ownerId: string) =>
  and(
    eq(conversationSections.id, sectionId),
    eq(conversationSections.ownerId, ownerId),
  );

/**
 * Drizzle queries of `conversation_sections` (history-organisation design-server.md, KD-2; owner-ordered-list.md):
 * every read and write goes by the owner, so another's section is as absent as a missing one.
 */
export class ConversationSectionsRepository {
  constructor(private readonly db: Db) {}

  /** The owner's sections in his order: by position, then by creation time. */
  list(ownerId: string): Promise<SectionRow[]> {
    return this.db.client
      .select(SECTION_COLUMNS)
      .from(conversationSections)
      .where(eq(conversationSections.ownerId, ownerId))
      .orderBy(
        asc(conversationSections.position),
        asc(conversationSections.createdAt),
      );
  }

  /** The owner's section; `undefined` for a missing or another's one. */
  async find(
    sectionId: string,
    ownerId: string,
  ): Promise<SectionRow | undefined> {
    const [row] = await this.db.client
      .select(SECTION_COLUMNS)
      .from(conversationSections)
      .where(owned(sectionId, ownerId));
    return row;
  }

  /** A new section of the owner, last in his order: the owner's greatest position plus one. */
  async create(ownerId: string, name: string): Promise<SectionRow> {
    const [row] = await this.db.client
      .insert(conversationSections)
      .values({
        ownerId,
        name,
        position: sql`(select coalesce(max(${conversationSections.position}), 0) + 1 from ${conversationSections} where ${conversationSections.ownerId} = ${ownerId})`,
      })
      .returning(SECTION_COLUMNS);
    if (row === undefined) throw new Error('Section insert returned no row');
    return row;
  }

  /** Renames the owner's section; `undefined` for a missing or another's one. */
  async rename(
    sectionId: string,
    ownerId: string,
    name: string,
  ): Promise<SectionRow | undefined> {
    const [row] = await this.db.client
      .update(conversationSections)
      .set({ name })
      .where(owned(sectionId, ownerId))
      .returning(SECTION_COLUMNS);
    return row;
  }

  /** Deletes the owner's section; its conversations' reference becomes null by the key. `false` — none was deleted. */
  async delete(sectionId: string, ownerId: string): Promise<boolean> {
    const rows = await this.db.client
      .delete(conversationSections)
      .where(owned(sectionId, ownerId))
      .returning({ id: conversationSections.id });
    return rows.length > 0;
  }

  /** Writes the positions 1…n of the owner's sections in the order of `sectionIds`, in one query. */
  async writeOrder(
    ownerId: string,
    sectionIds: readonly string[],
  ): Promise<void> {
    if (sectionIds.length === 0) return;
    const values = sql.join(
      sectionIds.map((id, index) => sql`(${id}::uuid, ${index + 1}::int)`),
      sql`, `,
    );
    await this.db.client.execute(sql`
      update ${conversationSections}
      set position = ordered.position
      from (values ${values}) as ordered (id, position)
      where ${conversationSections.id} = ordered.id
        and ${conversationSections.ownerId} = ${ownerId}`);
  }
}
