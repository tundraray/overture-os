import type { AppStoreRecord, StoreListArgs } from '@overture-os/contracts';
import type { AppRecordRow, AppRecordsQuery } from '@overture-os/db';

/**
 * The rules of an app's store: the read of a collection and a record as the
 * program and a function get it.
 */

/** The query of `store_list`: equality on every field of `where`; without `orderBy` in the order of creation. */
export function storeListQuery(args: StoreListArgs): AppRecordsQuery {
  return {
    where: Object.entries(args.where ?? {}),
    orderBy: args.orderBy ?? 'createdAt',
    order: args.order,
  };
}

/** A stored row as a record: its data with the server's fields over it. */
export function storeRecordOf(row: AppRecordRow): AppStoreRecord {
  return {
    ...(row.data as Record<string, unknown>),
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
