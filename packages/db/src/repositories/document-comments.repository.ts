import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Db } from '../db';
import { documentComments, identityUsers } from '../schema';

/** A row of `document_comments` with its author's name: a comment, or a reply when `parentId` is set. */
export type DocumentCommentRow = typeof documentComments.$inferSelect & {
  readonly authorName: string;
  readonly authorEmail: string;
};

/** Drizzle queries of `document_comments`: people's comments on a document and the replies to them. */
export class DocumentCommentsRepository {
  constructor(private readonly db: Db) {}

  /** The comments and the replies of the document, oldest first. */
  async list(documentId: number): Promise<DocumentCommentRow[]> {
    const rows = await this.db.client
      .select({
        comment: documentComments,
        authorName: identityUsers.name,
        authorEmail: identityUsers.email,
      })
      .from(documentComments)
      .innerJoin(identityUsers, eq(identityUsers.id, documentComments.authorId))
      .where(eq(documentComments.documentId, documentId))
      .orderBy(asc(documentComments.createdAt), asc(documentComments.id));

    return rows.map(({ comment, ...author }) => ({ ...comment, ...author }));
  }

  /** Writes a comment or a reply; its id. */
  async insert(row: typeof documentComments.$inferInsert): Promise<string> {
    const [created] = await this.db.client
      .insert(documentComments)
      .values(row)
      .returning({ id: documentComments.id });

    return created!.id;
  }

  async update(
    id: string,
    patch: Partial<
      Pick<typeof documentComments.$inferSelect, 'text' | 'resolvedAt'>
    >,
  ): Promise<void> {
    await this.db.client
      .update(documentComments)
      .set(patch)
      .where(eq(documentComments.id, id));
  }

  /** Marks an open comment handed to the agent, once; false — it is resolved, deleted or already handed. */
  async markHanded(id: string): Promise<boolean> {
    const rows = await this.db.client
      .update(documentComments)
      .set({ handedAt: sql`now()` })
      .where(
        and(
          eq(documentComments.id, id),
          isNotNull(documentComments.text),
          isNull(documentComments.resolvedAt),
          isNull(documentComments.handedAt),
        ),
      )
      .returning({ id: documentComments.id });

    return rows.length > 0;
  }

  /** Deletes a reply, or a comment with its replies. */
  async delete(id: string): Promise<void> {
    await this.db.client
      .delete(documentComments)
      .where(eq(documentComments.id, id));
  }
}
