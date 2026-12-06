import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import type {
  CreateRecordBody,
  RecordDetail,
  RecordSummary,
  UpdateRecordBody,
} from '@overture-os/contracts';
import { Db } from '@overture-os/db';
import {
  LibraryRecords,
  notFound,
  recordFields,
} from './records/library-records';
import { LibrarySave } from './records/library-save';
import type {
  LibraryActor,
  PanelServerFacts,
  ServerFacts,
} from './library.types';

/**
 * The library of the admin panel (design-library.md, KD-2; plugins design-plugins.md, KD-8): its list holds the
 * system records and every plugin, read under the panel condition; its record routes reach only the system
 * records, which it creates and deletes (KD-11) — a plugin and its records are led on the library's own routes. A
 * record outside answers as a missing one.
 */
@Injectable()
export class LibraryPanelService {
  constructor(
    private readonly db: Db,
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** GET /api/admin/library/system: the system records and the plugins not deleted, whole audience. */
  async panelList(
    actor: LibraryActor,
    facts: ServerFacts,
  ): Promise<RecordSummary[]> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const [records, context] = await Promise.all([
      this.records.panel('list'),
      this.records.contextOf(viewer, actor, 'panel', facts),
    ]);
    const summaries = await this.records.summaries(records, context);
    this.logger.info('library operation', {
      operation: 'panel_list',
      viewerId: actor.id,
      outcome: 'ok',
      count: summaries.length,
      durationMs: Date.now() - startedAt,
    });
    return summaries;
  }

  /** GET /api/admin/library/:id: a system record; any other — 404. */
  async panelGet(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const record = await this.records.panelOr404(id);
    if (record.ownerId !== null) throw notFound();
    const detail = await this.records.detail(
      record,
      viewer,
      actor,
      'panel',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'panel_get',
      viewerId: actor.id,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /** POST /api/admin/library: a system record without an owner, its version 1 by the administrator (KD-11). */
  async createSystem(
    actor: LibraryActor,
    body: CreateRecordBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const author = await this.records.viewerOf(actor.id);
    const result = await this.saving.save({
      scope: 'system',
      author,
      target: null,
      body,
      servers: facts.registryServers,
    });
    const detail = await this.saving.savedDetail(
      result,
      author,
      actor,
      'panel',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'create_system',
      actorId: actor.id,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /** DELETE /api/admin/library/:id: a system record marked deleted; not a system one — 404, a built-in one — 422. */
  async deleteSystem(actor: LibraryActor, id: string): Promise<void> {
    const startedAt = Date.now();
    const record = await this.db.transaction(async () => {
      const found = await this.records.panelOr404(id);
      if (found.ownerId !== null) throw notFound();
      await this.records.deleteChecked(actor.id, found);
      return found;
    });
    this.logger.info('library operation', {
      operation: 'delete_system',
      actorId: actor.id,
      outcome: 'ok',
      ...recordFields({ ...record, kind: record.body.kind }),
      durationMs: Date.now() - startedAt,
    });
  }

  /** PUT /api/admin/library/:id: a system record; any other — 404. */
  async updateSystem(
    actor: LibraryActor,
    id: string,
    body: UpdateRecordBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const author = await this.records.viewerOf(actor.id);
    const result = await this.saving.save({
      scope: 'system',
      author,
      target: { id, version: body.version },
      body,
      servers: facts.registryServers,
    });
    const detail = await this.saving.savedDetail(
      result,
      author,
      actor,
      'panel',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'update_system',
      actorId: actor.id,
      fromVersion: body.version,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }
}
