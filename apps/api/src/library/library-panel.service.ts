import { Injectable } from '@nestjs/common';

import type {
  CreateRecordBody,
  RecordDetail,
  RecordSummary,
  UpdateRecordBody,
} from '@overture-os/contracts';
import { Db } from '@overture-os/db';

import { IdentityDirectory } from '../identity/identity-directory';

import type {
  LibraryActor,
  PanelServerFacts,
  SaveBody,
  ServerFacts,
} from './library.types';
import { LibraryRecords, notFound, readOnly } from './records/library-records';
import { LibrarySave } from './records/library-save';
import { isShipped } from './records/plugin-rules';

/**
 * The library of the admin panel (design-library.md, KD-2; plugins design-plugins.md, KD-8): its list holds the
 * system records and every plugin, read under the panel condition; its record routes reach only the system
 * records, which it creates and deletes (KD-11) — a plugin and its records are led on the library's own routes. A
 * record outside answers as a missing one. A shipped plugin and its records have no owner either: they are read here
 * and never changed.
 */
@Injectable()
export class LibraryPanelService {
  constructor(
    private readonly db: Db,
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
    private readonly identity: IdentityDirectory,
  ) {}

  /** GET /api/admin/library/system: the system records and the plugins not deleted, whole audience. */
  async panelList(
    actor: LibraryActor,
    facts: ServerFacts,
  ): Promise<RecordSummary[]> {
    const viewer = await this.identity.viewerOf(actor.id);
    const [records, context] = await Promise.all([
      this.records.panel('list'),
      this.records.contextOf(viewer, actor, 'panel', facts),
    ]);
    return this.records.summaries(records, context);
  }

  /** GET /api/admin/library/:id: a system record, a shipped plugin or a record of one; any other — 404. */
  async panelGet(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const viewer = await this.identity.viewerOf(actor.id);
    const record = await this.records.panelOr404(id);
    if (record.ownerId !== null) throw notFound();
    return this.records.detail(record, viewer, actor, 'panel', facts);
  }

  /** POST /api/admin/library: a system record without an owner, its version 1 by the administrator (KD-11). */
  async createSystem(
    actor: LibraryActor,
    body: CreateRecordBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    return this.saveSystem(actor, null, body, facts);
  }

  /**
   * DELETE /api/admin/library/:id: a system record marked deleted; not a system one — 404, a built-in one — 422, of a
   * shipped plugin — 403 RECORD_READ_ONLY.
   */
  async deleteSystem(actor: LibraryActor, id: string): Promise<void> {
    await this.db.transaction(async () => {
      const found = await this.records.panelOr404(id);
      if (found.ownerId !== null) throw notFound();
      if (isShipped(found)) throw readOnly();
      await this.records.deleteChecked(actor.id, found);
    });
  }

  /** PUT /api/admin/library/:id: a system record; of a shipped plugin — 403 RECORD_READ_ONLY, any other — 404. */
  async updateSystem(
    actor: LibraryActor,
    id: string,
    body: UpdateRecordBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    return this.saveSystem(actor, { id, version: body.version }, body, facts);
  }

  /** Writes a system record, a new one when `target` is `null`, choosing from the whole MCP registry. */
  private async saveSystem(
    actor: LibraryActor,
    target: { readonly id: string; readonly version: number } | null,
    body: SaveBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    const author = await this.identity.viewerOf(actor.id);
    const result = await this.saving.save({
      scope: 'system',
      author,
      target,
      body,
      servers: facts.registryServers,
    });
    return this.saving.savedDetail(result, author, actor, 'panel', facts);
  }
}
