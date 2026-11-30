import { Injectable } from '@nestjs/common';
import {
  type AgentVersion,
  type BuiltinKey,
  type CopyRecordBody,
  type CopyResult,
  type CreateLibraryBody,
  isStartable,
  type LibraryChoices,
  type PluginContent,
  type PluginEnabled,
  PluginContentSchema,
  type RecordAudienceBody,
  type RecordBody,
  type RecordDetail,
  type RecordHeader,
  type RecordSummary,
  type ResolvedAgent,
  type ResolvedRecord,
  type RollbackRecordBody,
  type SkillVersion,
  type UpdateLibraryBody,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  Db,
  IdentityRolesRepository,
  type LibraryViewer,
} from '@overture-os/db';
import { AccessService } from '../access/access.service';
import { isUuid } from '../common/is-uuid';
import { parseOrValidationFailed } from '../common/zod-validation.pipe';
import { IdentityDirectory } from '../identity/identity-directory';
import { identityError } from '../identity/identity.errors';
import { SettingsService } from '../settings/settings.service';
import { decidePluginAudience } from './records/audience-rules';
import { planCopy, replaceModel } from './records/copy-rules';
import {
  LibraryRecords,
  notFound,
  present,
  readOnly,
  recordFields,
  refersToRecords,
} from './records/library-records';
import { LibrarySave } from './records/library-save';
import { kindChangedError, libraryError } from './library.errors';
import type {
  MemoryTarget,
  LibraryActor,
  LibraryRecord,
  PanelServerFacts,
  ServerFacts,
  TrainingTarget,
} from './library.types';
import {
  decideRelease,
  inPlugin,
  isPersonalOf,
  leadsPlugin,
  rollbackTarget,
} from './records/plugin-rules';
import { recordHeader, resolvedRecord } from './records/record-view';
import { recordBody } from './records/stored-records';

/** A plugin as the library reads it (plugins KD-1). */
type PluginRecord = LibraryRecord & {
  readonly body: Extract<RecordBody, { kind: 'plugin' }>;
};

function isPlugin(record: LibraryRecord): record is PluginRecord {
  return record.body.kind === 'plugin';
}

/** Throws the answer of a guarded activation that did not happen: `stale` — the version the lead saw is no longer active. */
function activationRefusal(
  outcome: 'activated' | 'stale' | 'name_taken',
): void {
  if (outcome === 'stale') throw libraryError('RECORD_VERSION_CONFLICT');
  if (outcome === 'name_taken') throw libraryError('RECORD_NAME_TAKEN', 'own');
}

/**
 * The library for the employee and for the `runtime` part (design-library.md, KD-1, KD-2, KD-4–KD-7).
 * Records are read only through the repository's two conditions — visibility and the panel's
 * (ADR-0016) — and an invisible record answers as a missing one. A write and its audit event are one
 * transaction; the facts of the agents package come in as input, so the module does not import `AgentsModule`
 * (KD-6). The admin panel is `LibraryPanelService`, the main chat's record tools `LibraryChatService`.
 */
@Injectable()
export class LibraryService {
  constructor(
    private readonly db: Db,
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
    private readonly repository: AgentsRepository,
    private readonly settings: SettingsService,
    private readonly access: AccessService,
    private readonly identity: IdentityDirectory,
    private readonly roles: IdentityRolesRepository,
  ) {}

  // ---------- Employee ----------

  /** GET /api/library: the records the viewer sees, by name. */
  list(actor: LibraryActor, facts: ServerFacts): Promise<RecordSummary[]> {
    return this.records.logged(
      'list',
      { viewerId: actor.id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const [records, context] = await Promise.all([
          this.records.visible(viewer),
          this.records.contextOf(viewer, actor, 'employee', facts),
        ]);
        return this.records.summaries(records, context);
      },
      (records) => ({ count: records.length }),
    );
  }

  /**
   * GET /api/library/:id. The one who leads a plugin reads it and its records by the panel condition, a record in
   * its active version; anyone else reads the record as his list holds it (plugins KD-8). 404 RECORD_NOT_FOUND.
   */
  get(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'get',
      { viewerId: actor.id, recordId: id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const record =
          (await this.ledRead(actor, viewer, id)) ??
          (await this.records.visibleOr404(viewer, id));
        return this.records.detail(record, viewer, actor, 'employee', facts);
      },
      recordFields,
    );
  }

  /**
   * POST /api/library: a personal record in version 1, offered in the chat, or a plugin with an empty first
   * version (plugins design-plugins.md, «`POST /api/library`»).
   */
  create(
    actor: LibraryActor,
    body: CreateLibraryBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'create',
      { actorId: actor.id, kind: body.kind },
      async () => {
        if (body.kind === 'plugin')
          return this.createPlugin(actor, body, facts);
        const author = await this.records.viewerOf(actor.id);
        const result = await this.saving.save({
          scope: 'employee',
          author,
          target: null,
          body,
          servers: facts.usableServers,
        });
        return this.saving.savedDetail(
          result,
          author,
          actor,
          'employee',
          facts,
        );
      },
      recordFields,
    );
  }

  /**
   * A plugin of the actor, its first version without records and servers (plugins FR-08, FR-09): only for the one
   * with the right to lead plugins or an administrator — else 403 RECORD_READ_ONLY; a name taken among the
   * plugins — 409 RECORD_NAME_TAKEN `own`.
   */
  private async createPlugin(
    actor: LibraryActor,
    body: Extract<CreateLibraryBody, { kind: 'plugin' }>,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const author = await this.records.viewerOf(actor.id);
    // A disabled author sees no record, so whatever was written could not be read back (KD-2).
    if (!author.active) throw notFound();
    if (!leadsPlugin(actor, { ownerId: author.id })) throw readOnly();
    const empty: PluginContent = { records: [], servers: [] };
    const plugin = await this.db.transaction(async () => {
      const inserted = await this.repository.insert({
        ownerId: author.id,
        name: body.name,
        description: body.description,
        offerInChat: true,
        kind: body.kind,
        content: empty,
        authorId: author.id,
      });
      if (inserted.outcome === 'name_taken')
        throw libraryError('RECORD_NAME_TAKEN', 'own');
      const created = present(
        await this.records.visibleOne(author, inserted.id),
        inserted.id,
      );
      await this.records.audit(author.id, 'library_create', null, created);
      return created;
    });
    return this.records.detail(plugin, author, actor, 'employee', facts);
  }

  /**
   * A plugin or a record of one the actor leads, by the panel condition (plugins KD-8): a plugin as his list
   * holds it when it does, for its `enabled`; `undefined` when the record is no plugin's or he does not lead it.
   */
  private async ledRead(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
  ): Promise<LibraryRecord | undefined> {
    const record = isUuid(id) ? await this.records.panelOne(id) : undefined;
    if (
      record === undefined ||
      !inPlugin(record) ||
      !leadsPlugin(actor, record)
    )
      return undefined;
    return this.leadView(viewer, record);
  }

  /**
   * A record its lead read by the panel condition, as he is shown it: a plugin as his list holds it when it does,
   * for its `enabled` (plugins KD-8).
   */
  private async leadView(
    viewer: LibraryViewer,
    record: LibraryRecord,
  ): Promise<LibraryRecord> {
    if (record.body.kind !== 'plugin') return record;
    return (await this.records.visibleOne(viewer, record.id)) ?? record;
  }

  /**
   * A plugin the actor leads, by the panel condition (KD-8): a holder who does not lead it — 403 RECORD_READ_ONLY;
   * a disabled actor, anyone else, a record that is no plugin — 404.
   */
  private async ledPlugin(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
    operation: string,
  ): Promise<PluginRecord> {
    if (!viewer.active) throw notFound();
    const record = await this.records.ledOne(actor, viewer, id, operation);
    if (record === undefined || !isPlugin(record)) throw notFound();
    return record;
  }

  /**
   * PUT /api/library/:id. A record of a plugin is saved in the scope `plugin` by the one who leads it (KD-9).
   * 404, 403 RECORD_READ_ONLY, 409, 422.
   */
  update(
    actor: LibraryActor,
    id: string,
    body: UpdateLibraryBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    if (body.kind === 'plugin') return this.release(actor, id, body, facts);
    return this.records.logged(
      'update',
      { actorId: actor.id, recordId: id, fromVersion: body.version },
      async () => {
        const author = await this.records.viewerOf(actor.id);
        const target = { id, version: body.version };
        const panel = isUuid(id) ? await this.records.panelOne(id) : undefined;
        const fields = { author, body, servers: facts.usableServers };
        const result = await this.saving.save(
          panel !== undefined && inPlugin(panel)
            ? { ...fields, scope: 'plugin', target, lead: actor }
            : { ...fields, scope: 'employee', target },
        );
        return this.saving.savedDetail(
          result,
          author,
          actor,
          'employee',
          facts,
        );
      },
      recordFields,
    );
  }

  /**
   * A plugin's save — its release (plugins KD-4, Flow 1): `records` built from the plugin's records not deleted in
   * their active versions, the version made and activated with `library_update` in one transaction, only while the
   * version the lead saw is active. 404, 403 RECORD_READ_ONLY, 409 RECORD_VERSION_CONFLICT or RECORD_NAME_TAKEN
   * `own`, 422 `server_not_allowed`; a refusal leaves no version.
   */
  private async release(
    actor: LibraryActor,
    id: string,
    body: Extract<UpdateLibraryBody, { kind: 'plugin' }>,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    const { detail } = await this.records.logged(
      'release',
      { actorId: actor.id, pluginId: id, fromVersion: body.version },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const { after, draftIncluded } = await this.db.transaction(async () => {
          const before = await this.releasedPlugin(actor, viewer, id);
          const members = await this.repository.findPluginRecords(before.id);
          const live = members.filter((member) => member.deletedAt === null);
          const decision = decideRelease({
            pluginId: before.id,
            members,
            versions: await this.repository.findVersions(
              live.map((member) => member.versionId),
            ),
            servers: body.content.servers,
            registryServers: facts.registryServers,
            previous: before.body.content,
          });
          if (decision.kind === 'refused')
            throw libraryError('RECORD_REJECTED', decision.reason);
          // A plugin past 50 records is refused as a body past the schema's bounds; no version is made.
          const content = parseOrValidationFailed(
            PluginContentSchema,
            decision.content,
          );
          const created = await this.repository.createVersion({
            agentId: before.id,
            content,
            authorId: viewer.id,
          });
          if (created.outcome === 'number_taken')
            throw libraryError('RECORD_VERSION_CONFLICT');
          activationRefusal(
            await this.repository.activateVersion({
              agentId: before.id,
              versionId: created.id,
              expectedNumber: body.version,
              name: body.name,
              description: body.description,
            }),
          );
          const record = present(await this.records.panelOne(id), id);
          await this.records.audit(viewer.id, 'library_update', before, record);
          return { after: record, draftIncluded: decision.draftIncluded };
        });
        const shown = await this.leadView(viewer, after);
        return {
          detail: await this.records.detail(
            shown,
            viewer,
            actor,
            'employee',
            facts,
          ),
          draftIncluded,
        };
      },
      ({ detail, draftIncluded }) => ({
        toVersion: detail.version,
        records:
          detail.kind === 'plugin' ? detail.content.records.length : undefined,
        servers:
          detail.kind === 'plugin' ? detail.content.servers.length : undefined,
        draftIncluded,
      }),
    );
    return detail;
  }

  /** The plugin a release body names; a plugin's body on any other record would change its kind (400). */
  private async releasedPlugin(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
  ): Promise<PluginRecord> {
    if (!viewer.active) throw notFound();
    const record =
      (await this.records.ledOne(actor, viewer, id, 'release')) ??
      (await this.records.personalOr403(viewer, id));
    if (!isPlugin(record)) throw kindChangedError();
    return record;
  }

  /**
   * The plugin's rollback (plugins KD-4, Flow 1): the version with the highest number below the active one becomes
   * active, nothing is rebuilt; written with `library_rollback`. 404 — the first version is active, 409
   * RECORD_VERSION_CONFLICT — `version` is no longer active, 403 RECORD_READ_ONLY.
   */
  rollback(
    actor: LibraryActor,
    id: string,
    { version }: RollbackRecordBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'rollback',
      { actorId: actor.id, pluginId: id, fromVersion: version },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const after = await this.db.transaction(async () => {
          const before = await this.ledPlugin(actor, viewer, id, 'rollback');
          if (before.version !== version)
            throw libraryError('RECORD_VERSION_CONFLICT');
          const target = rollbackTarget(
            await this.repository.pluginVersions(before.id),
            version,
          );
          if (target === undefined) throw notFound();
          activationRefusal(
            await this.repository.activateVersion({
              agentId: before.id,
              versionId: target.id,
              expectedNumber: version,
              name: before.name,
              description: before.description,
            }),
          );
          const record = present(await this.records.panelOne(id), id);
          await this.records.audit(
            viewer.id,
            'library_rollback',
            before,
            record,
          );
          return record;
        });
        const shown = await this.leadView(viewer, after);
        return this.records.detail(shown, viewer, actor, 'employee', facts);
      },
      (detail) => ({ toVersion: detail.version }),
    );
  }

  /**
   * A record its lead removed from the plugin, put back (plugins KD-4): its deletion mark lifted, written with
   * `library_restore`. 404 — not a plugin's record, not deleted, or its plugin deleted; 403 RECORD_READ_ONLY; 409
   * RECORD_NAME_TAKEN `own` — a record of the plugin holds its name.
   */
  restore(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    return this.records.logged(
      'restore',
      { actorId: actor.id, recordId: id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const record = await this.db.transaction(async () => {
          const row = isUuid(id)
            ? await this.repository.findAny(id)
            : undefined;
          if (row?.pluginId == null) throw notFound();
          await this.ledPlugin(actor, viewer, row.pluginId, 'restore');
          if (row.deletedAt === null) throw notFound();
          if ((await this.repository.restore(id)) === 'name_taken')
            throw libraryError('RECORD_NAME_TAKEN', 'own');
          const restored = present(await this.records.panelOne(id), id);
          await this.records.audit(
            viewer.id,
            'library_restore',
            null,
            restored,
          );
          return restored;
        });
        return this.records.detail(record, viewer, actor, 'employee', facts);
      },
      (detail) => ({
        ...recordFields(detail),
        pluginId: detail.plugin?.id ?? null,
      }),
    );
  }

  /**
   * The viewer turns a plugin on or off for himself (plugins KD-5, Flow 2): only a plugin his list holds — one he
   * owns or holds — else 404. The enablement row is inserted or deleted with `library_enable`; the same value again
   * changes nothing. The row does not depend on the holders, so it outlives the end and the return of a share.
   */
  setEnabled(
    actor: LibraryActor,
    id: string,
    { enabled }: PluginEnabled,
  ): Promise<PluginEnabled> {
    return this.records.logged(
      'enable',
      { viewerId: actor.id, pluginId: id, enabled },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        await this.db.transaction(async () => {
          const plugin = await this.records.visibleOr404(viewer, id);
          if (!isPlugin(plugin)) throw notFound();
          if (plugin.enabled === enabled) return;
          if (enabled) await this.repository.enablePlugin(viewer.id, plugin.id);
          else await this.repository.disablePlugin(viewer.id, plugin.id);
          await this.records.audit(
            viewer.id,
            'library_enable',
            plugin,
            plugin,
            { enabled },
          );
        });
        return { enabled };
      },
    );
  }

  /**
   * PUT /api/library/:id/audience: who a plugin is shared with (plugins KD-6), read, decided and written with
   * `library_audience` in one transaction; the version stays. 404 — no plugin or unseen, 403 RECORD_READ_ONLY — a
   * holder who does not lead it, 403 ADMIN_REQUIRED — a lead without the admin right changed "all" or the roles,
   * 422 `holder_not_found`.
   */
  async setAudience(
    actor: LibraryActor,
    id: string,
    body: RecordAudienceBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const { detail } = await this.records.logged(
      'audience',
      {
        actorId: actor.id,
        pluginId: id,
        by: actor.isAdmin ? 'admin' : 'lead',
        everyone: body.everyone,
        roles: body.roleIds.length,
        users: body.userIds.length,
      },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const { before, after } = await this.db.transaction(async () => {
          const plugin = await this.ledPlugin(actor, viewer, id, 'audience');
          const [existing, everyoneRoleId] = await Promise.all([
            this.identity.existing(body),
            this.roles.builtinId('everyone'),
          ]);
          const decision = decidePluginAudience({
            isAdmin: actor.isAdmin,
            current: {
              everyone: plugin.holders.everyone,
              roleIds: plugin.holders.roles.map((role) => role.id),
              userIds: plugin.holders.users.map((user) => user.id),
            },
            body,
            existingRoleIds: existing.roleIds,
            existingUserIds: existing.userIds,
            everyoneRoleId,
          });
          if (decision.kind === 'admin_required')
            throw identityError('ADMIN_REQUIRED');
          if (decision.kind === 'refused')
            throw libraryError('RECORD_REJECTED', decision.reason);
          await this.repository.replaceHolders(plugin.id, decision.holders);
          const record = present(await this.records.panelOne(id), id);
          await this.records.audit(
            viewer.id,
            'library_audience',
            plugin,
            record,
          );
          return { before: plugin, after: record };
        });
        const shown = await this.leadView(viewer, after);
        return {
          before,
          detail: await this.records.detail(
            shown,
            viewer,
            actor,
            'employee',
            facts,
          ),
        };
      },
      ({ before }) => ({
        rolesBefore: before.holders.roles.length,
        usersBefore: before.holders.users.length,
        everyoneBefore: before.holders.everyone,
      }),
    );
    return detail;
  }

  /**
   * POST /api/library/:id/copy (Flow 3): a personal copy for the viewer — a new agent whose version 1 is
   * made from the source's active version; the original stays. With `pluginId` (plugins KD-9) the viewer's own
   * personal record (else 404) goes into a plugin he leads (else 403 RECORD_READ_ONLY, unseen — 404): owned by the
   * plugin's owner, named as the source (taken in the plugin — 409 `own`), naming only the plugin's and the
   * built-in records.
   */
  copy(
    actor: LibraryActor,
    id: string,
    { language, pluginId }: CopyRecordBody,
    facts: ServerFacts,
  ): Promise<CopyResult> {
    return this.records.logged(
      'copy',
      { actorId: actor.id, recordId: id, pluginId, language },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        const source = await this.records.visibleOr404(viewer, id);
        // A plugin is no record to copy: a copy would be a plugin made without the right to lead plugins.
        if (source.body.kind === 'plugin') throw notFound();
        if (pluginId !== undefined && !isPersonalOf(source, viewer.id))
          throw notFound();
        const plugin =
          pluginId === undefined
            ? undefined
            : await this.ledPlugin(actor, viewer, pluginId, 'copy');
        const refers = refersToRecords(source.body);
        const [allowedModels, defaultModel, visible, ownNames, builtinNames] =
          await Promise.all([
            this.records.allowedModelIds(viewer.id),
            this.access.defaultChatModel(),
            plugin === undefined
              ? this.records.visibleRecordIds(viewer, refers)
              : this.records.pluginRecordIds(viewer, plugin.id, refers),
            // A copy into a plugin is named as its source, so the names of the personal copy do not matter.
            plugin === undefined
              ? this.repository.names({ ownerId: viewer.id })
              : [],
            plugin === undefined ? this.repository.names('builtin') : [],
          ]);
        const plan = planCopy({
          name: source.name,
          body: source.body,
          takenNames: [...ownNames, ...builtinNames],
          usableServers: facts.usableServers,
          allowedModels,
          defaultModel,
          visibleAgentIds: visible.agentIds,
          visibleSkillIds: visible.skillIds,
          language,
        });
        const ownerId = plugin === undefined ? viewer.id : plugin.ownerId;
        // A plugin is always created with its owner (KD-2): one without is broken data.
        if (ownerId === null)
          throw new Error(`plugin ${pluginId} has no owner`);
        const copied = await this.db.transaction(async () => {
          const inserted = await this.repository.insert({
            ownerId,
            ...(plugin === undefined ? {} : { pluginId: plugin.id }),
            // Into a plugin the copy keeps the source's name, without the copy mark (KD-9).
            name: plugin === undefined ? plan.name : source.name,
            description: source.description,
            offerInChat: true,
            kind: plan.body.kind,
            content: plan.body.content,
            authorId: viewer.id,
          });
          if (inserted.outcome === 'name_taken')
            throw libraryError('RECORD_NAME_TAKEN', 'own');
          const record = present(
            plugin === undefined
              ? await this.records.visibleOne(viewer, inserted.id)
              : await this.records.panelOne(inserted.id),
            inserted.id,
          );
          await this.records.audit(viewer.id, 'library_copy', null, record, {
            copiedFrom: source.id,
            ...(plugin === undefined ? {} : { pluginId: plugin.id }),
          });
          return record;
        });
        return {
          record: await this.records.detail(
            copied,
            viewer,
            actor,
            'employee',
            facts,
          ),
          removedServers: plan.removedServers,
          replacedModels: plan.replacedModels,
          removedAgents: plan.removedAgents,
          removedSkills: plan.removedSkills,
        };
      },
      (result) => ({
        ...recordFields(result.record),
        copiedFrom: id,
        droppedReferences:
          result.removedAgents.length + result.removedSkills.length,
      }),
    );
  }

  /**
   * DELETE /api/library/:id: the owner's own record, or a plugin or a record of one by the one who leads it,
   * marked deleted (KD-7; plugins KD-4: recipients lose a plugin's records at once, a removed record with the next
   * release). 404, 403 RECORD_READ_ONLY.
   */
  async delete(actor: LibraryActor, id: string): Promise<void> {
    await this.records.logged(
      'delete',
      { actorId: actor.id, recordId: id },
      async () => {
        const viewer = await this.records.viewerOf(actor.id);
        return this.db.transaction(async () => {
          const record =
            (await this.records.ledOne(actor, viewer, id, 'delete')) ??
            (await this.records.personalOr403(viewer, id));
          await this.records.deleteChecked(actor.id, record);
          return record;
        });
      },
      (record) => ({
        ...recordFields({ ...record, kind: record.body.kind }),
        pluginId: record.plugin?.id ?? null,
      }),
    );
  }

  /**
   * GET /api/library/choices: the servers usable to the employee, the model of a new record — the
   * replacement of Flow 3 applied to the default chat model: itself when allowed, else the first
   * allowed, else itself; `null` while none is chosen (KD-5) — and "Maximum steps" of a new record
   * from the library's settings.
   */
  choices(actor: LibraryActor, facts: ServerFacts): Promise<LibraryChoices> {
    return this.records.logged('choices', { viewerId: actor.id }, async () => {
      const [allowedModels, defaultModel, settings] = await Promise.all([
        this.records.allowedModelIds(actor.id),
        this.access.defaultChatModel(),
        this.settings.read('library_settings'),
      ]);
      return {
        servers: [...facts.usableServers].sort(),
        defaultModel:
          defaultModel === null
            ? null
            : replaceModel(defaultModel, { allowedModels, defaultModel }),
        defaultMaxTurns: settings.value.defaultMaxTurns,
      };
    });
  }

  /**
   * The access rule of /api/library/:id/memory (self-learning design-memory.md KD-5; plugins design-plugins.md,
   * KD-7): open to the author of a personal deep agent, to an admin on a built-in one, and to the lead of a
   * plugin's one (`leadsPlugin`), which is read in the panel. A deep agent neither visible nor opened by the
   * panel, missing, or an agent — 404 RECORD_NOT_FOUND; visible but not open — 403 MEMORY_FORBIDDEN, as for a
   * plugin's recipient. Writes nothing.
   */
  memoryTarget(actor: LibraryActor, recordId: string): Promise<MemoryTarget> {
    return this.records.logged(
      'memory_target',
      { viewerId: actor.id, recordId },
      async () => {
        if (!isUuid(recordId)) throw notFound();
        const viewer = await this.records.viewerOf(actor.id);
        const [visible, panel] = await Promise.all([
          this.records.visibleOne(viewer, recordId),
          actor.isAdmin || actor.managePlugins
            ? this.records.panelOne(recordId)
            : undefined,
        ]);
        const openedByPanel =
          panel !== undefined &&
          (inPlugin(panel) ? leadsPlugin(actor, panel) : actor.isAdmin);
        const record = openedByPanel ? panel : visible;
        if (record === undefined || record.body.kind !== 'deep_agent')
          throw notFound();
        if (!openedByPanel && !isPersonalOf(record, viewer.id))
          throw libraryError('MEMORY_FORBIDDEN');
        return {
          agentId: record.id,
          selfLearning: record.body.content.selfLearning,
        };
      },
    );
  }

  /**
   * The deep agent of /api/library/:id/training (self-learning design-training.md, KD-8; plugins
   * design-plugins.md, KD-7): the one the actor sees, or one in the panel for a holder of the right to train any
   * agent and for the lead of a plugin's agent — then in its active version, the draft a training's version
   * replaces. Missing, deleted, invisible, not a deep agent — 404 RECORD_NOT_FOUND. Whether the actor may train
   * it is `canTrain`'s. Writes nothing.
   */
  trainingTarget(
    actor: LibraryActor & { readonly trainAny: boolean },
    recordId: string,
  ): Promise<TrainingTarget> {
    return this.records.logged(
      'training_target',
      { viewerId: actor.id, recordId },
      async () => {
        if (!isUuid(recordId)) throw notFound();
        const viewer = await this.records.viewerOf(actor.id);
        const [visible, panel] = await Promise.all([
          this.records.visibleOne(viewer, recordId),
          actor.trainAny || actor.isAdmin || actor.managePlugins
            ? this.records.panelOne(recordId)
            : undefined,
        ]);
        const openedByPanel =
          panel !== undefined &&
          (actor.trainAny || (inPlugin(panel) && leadsPlugin(actor, panel)));
        const record = openedByPanel ? panel : visible;
        if (record === undefined || record.body.kind !== 'deep_agent')
          throw notFound();
        return {
          agentId: record.id,
          name: record.name,
          description: record.description,
          builtinKey: record.builtinKey,
          isAuthor: inPlugin(record)
            ? leadsPlugin(actor, record)
            : record.ownerId === viewer.id,
          inPanel: openedByPanel && actor.trainAny,
          activeVersion: { id: record.versionId, number: record.version },
          selfLearning: record.body.content.selfLearning,
        };
      },
    );
  }

  // ---------- For the runtime part ----------

  /** The record to start, as the viewer sees it; `null` for an invisible, deleted or missing one. */
  resolve(viewerId: string, recordId: string): Promise<ResolvedRecord | null> {
    return this.records.logged(
      'resolve',
      { viewerId, recordId },
      async () => {
        if (!isUuid(recordId)) return null;
        const viewer = await this.records.viewerOf(viewerId);
        const record = await this.records.visibleOne(viewer, recordId);
        return record === undefined ? null : resolvedRecord(record, viewerId);
      },
      (record) =>
        record === null ? { outcome: 'not_found' } : recordFields(record),
    );
  }

  /**
   * The default agent with this key and its active version, without a visibility check: it exists always
   * (data-model design-agents.md, port `RecordLibrary`). A missing one is a broken database.
   */
  resolveBuiltin(builtinKey: BuiltinKey): Promise<ResolvedAgent> {
    return this.records.logged(
      'resolve_builtin',
      { builtinKey },
      async () => {
        const record = await this.records.builtin(builtinKey);
        if (record === undefined)
          throw new Error(`The default agent ${builtinKey} is missing`);
        // No viewer: a default agent is a system one, nobody's own.
        const resolved = resolvedRecord(record, null);
        if (!isStartable(resolved))
          throw new Error(`The default agent ${builtinKey} is a skill`);
        return resolved;
      },
      recordFields,
    );
  }

  /**
   * A version by its id with its agent's id and kind and the parsed content, without a visibility check:
   * a conversation reads the version it started on, whose visibility its start checked (KD-6). A missing
   * one is a broken database: a conversation's version is kept by its foreign key.
   */
  version(versionId: string): Promise<AgentVersion> {
    return this.records.logged(
      'version',
      { versionId },
      async () => {
        const row = isUuid(versionId)
          ? await this.repository.findVersion(versionId)
          : undefined;
        if (row === undefined)
          throw new Error(`Agent version ${versionId} is missing`);
        const body = recordBody(row.kind, row.content);
        // A skill never starts, so no run is on a skill's version (agent-guidance KD-5).
        if (!isStartable(body))
          throw new Error(`Agent version ${versionId} is a skill's`);
        return {
          id: row.id,
          agentId: row.agentId,
          number: row.number,
          ...body,
        };
      },
      (version) => ({
        agentId: version.agentId,
        kind: version.kind,
        number: version.number,
      }),
    );
  }

  /**
   * The skill versions with these ids in the order of `versionIds`, in one read without a visibility check
   * (plugins design-skills.md, KD-2): the ids come from the viewer's list and a version never changes. An id
   * of another kind gives nothing.
   */
  skills(versionIds: readonly string[]): Promise<SkillVersion[]> {
    return this.records.logged(
      'skills',
      { listed: versionIds.length },
      async () => {
        const rows = await this.repository.findVersions(versionIds);
        return versionIds.flatMap((id) => {
          const row = rows.find((candidate) => candidate.id === id);
          if (row === undefined) return [];
          const body = recordBody(row.kind, row.content);
          return body.kind === 'skill'
            ? [
                {
                  id: row.id,
                  agentId: row.agentId,
                  number: row.number,
                  ...body,
                },
              ]
            : [];
        });
      },
      (skills) => ({ count: skills.length }),
    );
  }

  /** Every record the viewer sees, without content: the list of the main chat. */
  listVisible(viewerId: string): Promise<RecordHeader[]> {
    return this.records.logged(
      'list_visible',
      { viewerId },
      async () => {
        const viewer = await this.records.viewerOf(viewerId);
        const records = await this.records.visible(viewer);
        // An agent needs no plugin as a record (plugins KD-3): only its records, named `plugin:name`.
        return records
          .filter((record) => record.body.kind !== 'plugin')
          .map((record) => recordHeader(record, viewerId));
      },
      (headers) => ({ count: headers.length }),
    );
  }
}
