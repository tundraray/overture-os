import { Injectable } from '@nestjs/common';
import type {
  RecordDetail,
  RecordSummary,
  UpdateRecordBody,
} from '@overture-os/contracts';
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
 * built-in records and every plugin, read under the panel condition; its record routes reach only the built-in
 * records — a plugin and its records are led on the library's own routes. A record outside answers as a missing one.
 */
@Injectable()
export class LibraryPanelService {
  constructor(
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
  ) {}

  /** GET /api/admin/library/system: the built-in records and the plugins not deleted, whole audience. */
  panelList(actor: LibraryActor, facts: ServerFacts): Promise<RecordSummary[]> {
    return this.records.logged(
      'panel_list',
      { viewerId: actor.id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const [records, context] = await Promise.all([
          this.records.panel('list'),
          this.records.contextOf(viewer, actor, 'panel', facts),
        ]);
        return this.records.summaries(records, context);
      },
      (records) => ({ count: records.length }),
    );
  }

  /** GET /api/admin/library/:id: a built-in record; any other — 404. */
  panelGet(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'panel_get',
      { viewerId: actor.id, recordId: id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const record = await this.records.panelOr404(id);
        if (record.ownerId !== null) throw notFound();
        return this.records.detail(record, viewer, actor, 'panel', facts);
      },
      recordFields,
    );
  }

  /** PUT /api/admin/library/:id: a built-in record; any other — 404. */
  updateSystem(
    actor: LibraryActor,
    id: string,
    body: UpdateRecordBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'update_system',
      { actorId: actor.id, recordId: id, fromVersion: body.version },
      async () => {
        const author = await this.records.viewerOf(actor.id);
        const result = await this.saving.save({
          scope: 'system',
          author,
          target: { id, version: body.version },
          body,
          servers: facts.registryServers,
        });
        return this.saving.savedDetail(result, author, actor, 'panel', facts);
      },
      recordFields,
    );
  }
}
