import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { AppStoreOrder } from '@overture-os/contracts';

import type { Db } from '../db';
import { appRecords } from '../schema';
import { storableJson, storableText } from '../schema/helpers';

/** A row of `app_records`. */
export type AppRecordRow = typeof appRecords.$inferSelect;

/** Where a record lives: its app and collection. */
export interface AppCollectionRef {
  readonly appId: string;
  readonly collection: string;
}

/**
 * The read of a collection: records whose data fields equal every pair of `where`, ordered by `orderBy` — a server
 * field (`id`, `createdAt`, `updatedAt`) or a data field — in `order`.
 */
export interface AppRecordsQuery {
  readonly where: readonly (readonly [field: string, value: unknown])[];
  readonly orderBy: string;
  readonly order: AppStoreOrder;
}

/** The columns a collection may be ordered by under a record's server field names. */
const SERVER_COLUMNS: ReadonlyMap<string, AnyPgColumn> = new Map<
  string,
  AnyPgColumn
>([
  ['id', appRecords.id],
  ['createdAt', appRecords.createdAt],
  ['updatedAt', appRecords.updatedAt],
]);

function inCollection(ref: AppCollectionRef): SQL | undefined {
  return and(
    eq(appRecords.appId, ref.appId),
    eq(appRecords.collection, ref.collection),
  );
}

/** Drizzle queries of `app_records`. */
export class AppRecordsRepository {
  constructor(private readonly db: Db) {}

  /** The records of a collection by the query; equal values keep the order of creation. */
  async list(
    ref: AppCollectionRef,
    query: AppRecordsQuery,
  ): Promise<AppRecordRow[]> {
    const direction = query.order === 'desc' ? desc : asc;

    const orderColumn =
      SERVER_COLUMNS.get(query.orderBy) ??
      sql`${appRecords.data} -> ${storableText(query.orderBy)}`;

    return this.db.client
      .select()
      .from(appRecords)
      .where(
        and(
          inCollection(ref),
          ...query.where.map(
            ([field, value]) =>
              sql`${appRecords.data} -> ${storableText(field)} = ${storableJson(value)}::jsonb`,
          ),
        ),
      )
      .orderBy(
        direction(orderColumn),
        asc(appRecords.createdAt),
        asc(appRecords.id),
      );
  }

  async insert(
    ref: AppCollectionRef,
    data: Record<string, unknown>,
  ): Promise<AppRecordRow> {
    const [row] = await this.db.client
      .insert(appRecords)
      .values({ ...ref, data })
      .returning();

    if (row === undefined) throw new Error('app record insert returned no row');

    return row;
  }

  /** Merges `data` into the record's data; `undefined` when the collection holds no record with this id. */
  async update(
    ref: AppCollectionRef,
    id: string,
    data: Record<string, unknown>,
  ): Promise<AppRecordRow | undefined> {
    const [row] = await this.db.client
      .update(appRecords)
      .set({
        data: sql`${appRecords.data} || ${storableJson(data)}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(and(inCollection(ref), eq(appRecords.id, id)))
      .returning();

    return row;
  }

  /** Whether the collection held a record with this id. */
  async delete(ref: AppCollectionRef, id: string): Promise<boolean> {
    const rows = await this.db.client
      .delete(appRecords)
      .where(and(inCollection(ref), eq(appRecords.id, id)))
      .returning({ id: appRecords.id });

    return rows.length > 0;
  }
}
