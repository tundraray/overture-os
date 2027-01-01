import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Db } from '../db';
import { memoryVectors } from '../schema';

/** A row of `memory_vectors` to write: the vector of one version of a record. */
export type NewMemoryVectorRow = Pick<
  typeof memoryVectors.$inferInsert,
  'memoryId' | 'version' | 'embedding'
>;

/** The embedding model the rows of one search belong to. */
interface VectorModel {
  readonly model: string;
}

/**
 * Drizzle queries of `memory_vectors`, the vectors of memory records kept in Postgres: at most one row per
 * record, for one version and one model. Its three methods are the operations a memory search needs from a
 * vector store.
 */
export class MemoryVectorsRepository {
  constructor(private readonly db: Db) {}

  /** Which of these records have a vector on the model, and for which version. */
  stored(
    { model }: VectorModel,
    memoryIds: readonly string[],
  ): Promise<{ memoryId: string; version: number }[]> {
    return this.db.client
      .select({
        memoryId: memoryVectors.memoryId,
        version: memoryVectors.version,
      })
      .from(memoryVectors)
      .where(
        and(
          inArray(memoryVectors.memoryId, [...memoryIds]),
          eq(memoryVectors.model, model),
        ),
      );
  }

  /** Writes the vectors; a record's vector replaces its earlier one, whatever its version and model were. */
  async upsert(
    { model }: VectorModel,
    vectors: readonly NewMemoryVectorRow[],
  ): Promise<void> {
    await this.db.client
      .insert(memoryVectors)
      .values(vectors.map((vector) => ({ ...vector, model })))
      .onConflictDoUpdate({
        target: memoryVectors.memoryId,
        set: {
          version: sql`excluded.version`,
          model: sql`excluded.model`,
          embedding: sql`excluded.embedding`,
        },
      });
  }

  /**
   * The records among these whose vector on the model is closest to `vector`, closest first: the vectors are of
   * unit length, so closeness is the sum of the products of their coordinates.
   */
  nearest(
    { model }: VectorModel,
    query: {
      readonly memoryIds: readonly string[];
      readonly vector: readonly number[];
      readonly limit: number;
    },
  ): Promise<{ memoryId: string }[]> {
    const asked = sql.param([...query.vector], memoryVectors.embedding);
    const closeness = sql`(select sum(pair.stored * pair.asked) from unnest(${memoryVectors.embedding}, ${asked}::real[]) as pair(stored, asked))`;
    return this.db.client
      .select({ memoryId: memoryVectors.memoryId })
      .from(memoryVectors)
      .where(
        and(
          inArray(memoryVectors.memoryId, [...query.memoryIds]),
          eq(memoryVectors.model, model),
        ),
      )
      .orderBy(desc(closeness), memoryVectors.memoryId)
      .limit(query.limit);
  }
}
