import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import type {
  AppStoreOperation,
  AppStoreRecord,
  StoreCreateArgs,
  StoreDeleteArgs,
  StoreListArgs,
  StoreUpdateArgs,
} from '@overture-os/contracts';
import { AppRecordsRepository } from '@overture-os/db';

import type { AccessAudit } from '../access-gate';
import { ACCESS_AUDIT, AGENTS_LOGGER } from '../agents.tokens';

import { storeListQuery, storeRecordOf } from './app-store-rules';

/** Whose call on which app: the app is the caller's — a route's address or a function's run — never an argument. */
export interface AppStoreScope {
  readonly appId: string;
  readonly viewerId: string;
}

/** How a store operation on one record ended: its answer, or no record with this id in the collection. */
export type AppStoreAnswer<T> =
  | { readonly kind: 'result'; readonly result: T }
  | { readonly kind: 'record_not_found' };

const RECORD_NOT_FOUND = { kind: 'record_not_found' } as const;

function result<T>(value: T): AppStoreAnswer<T> {
  return { kind: 'result', result: value };
}

/** Only a uuid can name a record; any other id is a missing record, not a failed query. */
function isRecordId(id: string): boolean {
  return z.uuid().safeParse(id).success;
}

/**
 * The store of an open app: the four operations on the app's collections.
 * The caller has checked that the viewer sees the app; the store checks no rights. Every operation writes one
 * `app_store_call` audit record; a finished one writes one log record with the app, the viewer, the operation and the
 * collection, never the records' data. A thrown failure is logged by whoever handles it.
 */
@Injectable()
export class AppStore {
  private readonly logger: Logger;

  constructor(
    @Inject(AppRecordsRepository)
    private readonly records: AppRecordsRepository,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.app-store' });
  }

  async list(
    scope: AppStoreScope,
    args: StoreListArgs,
  ): Promise<AppStoreRecord[]> {
    const startedAt = Date.now();
    const rows = await this.audited(scope, 'store_list', () =>
      this.records.list(
        { appId: scope.appId, collection: args.collection },
        storeListQuery(args),
      ),
    );
    this.logger.info('app store call', {
      ...callFields(scope, 'store_list', args.collection),
      outcome: 'success',
      records: rows.length,
      durationMs: Date.now() - startedAt,
    });
    return rows.map(storeRecordOf);
  }

  async create(
    scope: AppStoreScope,
    args: StoreCreateArgs,
  ): Promise<AppStoreRecord> {
    const startedAt = Date.now();
    const row = await this.audited(scope, 'store_create', () =>
      this.records.insert(
        { appId: scope.appId, collection: args.collection },
        args.data,
      ),
    );
    this.logger.info('app store call', {
      ...callFields(scope, 'store_create', args.collection),
      outcome: 'success',
      recordId: row.id,
      durationMs: Date.now() - startedAt,
    });
    return storeRecordOf(row);
  }

  async update(
    scope: AppStoreScope,
    args: StoreUpdateArgs,
  ): Promise<AppStoreAnswer<AppStoreRecord>> {
    const startedAt = Date.now();
    const row = await this.audited(scope, 'store_update', async () =>
      isRecordId(args.id)
        ? this.records.update(
            { appId: scope.appId, collection: args.collection },
            args.id,
            args.data,
          )
        : undefined,
    );
    this.logger.info('app store call', {
      ...callFields(scope, 'store_update', args.collection),
      outcome: row === undefined ? 'record_not_found' : 'success',
      recordId: args.id,
      durationMs: Date.now() - startedAt,
    });
    return row === undefined ? RECORD_NOT_FOUND : result(storeRecordOf(row));
  }

  async delete(
    scope: AppStoreScope,
    args: StoreDeleteArgs,
  ): Promise<AppStoreAnswer<null>> {
    const startedAt = Date.now();
    const deleted = await this.audited(
      scope,
      'store_delete',
      async () =>
        isRecordId(args.id) &&
        this.records.delete(
          { appId: scope.appId, collection: args.collection },
          args.id,
        ),
    );
    this.logger.info('app store call', {
      ...callFields(scope, 'store_delete', args.collection),
      outcome: deleted ? 'success' : 'record_not_found',
      recordId: args.id,
      durationMs: Date.now() - startedAt,
    });
    return deleted ? result(null) : RECORD_NOT_FOUND;
  }

  /**
   * Runs one operation and writes its `app_store_call` audit record: no record (`undefined` or `false`) ends it
   * `failed`, and so does a thrown failure, which goes on to the caller.
   */
  private async audited<T>(
    scope: AppStoreScope,
    operation: AppStoreOperation,
    operate: () => Promise<T>,
  ): Promise<T> {
    const audit = (outcome: 'success' | 'failed') =>
      this.audit({
        kind: 'app_store_call',
        actor: scope.viewerId,
        objectType: 'app',
        objectId: `${scope.appId}/${operation}`,
        outcome,
      });
    let answer: T;
    try {
      answer = await operate();
    } catch (error) {
      await audit('failed');
      throw error;
    }
    await audit(
      answer === undefined || answer === false ? 'failed' : 'success',
    );
    return answer;
  }
}

/** The fields every log record of a store operation carries; never the records' data. */
function callFields(
  scope: AppStoreScope,
  operation: AppStoreOperation,
  collection: string,
) {
  return { ...scope, operation, collection };
}
