import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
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
  type RecordSummary,
  type RollbackRecordBody,
  type SkillVersion,
  type UpdateLibraryBody,
} from '@overture-os/contracts';
import {
  type AttachableSkill,
  type RecordHeader,
  type ResolvedAgent,
  type ResolvedRecord,
} from '@overture-os/agents';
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
import { SettingsService } from '../settings/settings.service';
import { decideAudience } from './records/audience-rules';
import { planCopy, replaceModel } from './records/copy-rules';
import {
  LibraryRecords,
  notFound,
  placeOf,
  present,
  readOnly,
  recordFields,
} from './records/library-records';
import { LibrarySave } from './records/library-save';
import { kindChangedError } from './library.errors';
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
import { contentSkills } from './records/record-content';
import { recordHeader, resolvedRecord } from './records/record-view';
import { recordBody } from './records/stored-records';
import { httpError } from '../common/api-error';

/** A plugin as the library reads it (plugins KD-1). */
type PluginRecord = LibraryRecord & {
  readonly body: Extract<RecordBody, { kind: 'plugin' }>;
};

function isPlugin(record: LibraryRecord): record is PluginRecord {
  return record.body.kind === 'plugin';
}

/** Throws the answer of a guarded activation that did not happen: `stale` — the version the actor saw is no longer active. */
function activationRefusal(
  outcome: 'activated' | 'stale' | 'name_taken',
): void {
  if (outcome === 'stale') throw httpError('RECORD_VERSION_CONFLICT');
  if (outcome === 'name_taken') throw httpError('RECORD_NAME_TAKEN', 'own');
}

/**
 * The library for the user and for the `runtime` part (design-library.md, KD-1, KD-2, KD-4–KD-7).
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
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  // ---------- User ----------

  /** GET /api/library: the records the viewer sees, by name. */
  async list(
    actor: LibraryActor,
    facts: ServerFacts,
  ): Promise<RecordSummary[]> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const [records, context] = await Promise.all([
      this.records.visible(viewer),
      this.records.contextOf(viewer, actor, 'user', facts),
    ]);
    const summaries = await this.records.summaries(records, context);
    this.logger.info('library operation', {
      operation: 'list',
      viewerId: actor.id,
      outcome: 'ok',
      count: summaries.length,
      durationMs: Date.now() - startedAt,
    });
    return summaries;
  }

  /**
   * GET /api/library/:id. The one who leads a plugin reads it and its records by the panel condition, a record in
   * its active version; anyone else reads the record as his list holds it (plugins KD-8). 404 RECORD_NOT_FOUND.
   */
  async get(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const record =
      (await this.ledRead(actor, viewer, id)) ??
      (await this.records.visibleOr404(viewer, id));
    const detail = await this.records.detail(
      record,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'get',
      viewerId: actor.id,
      recordId: id,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /**
   * POST /api/library: a personal record in version 1, offered in the chat, or a plugin with an empty first
   * version (plugins design-plugins.md, «`POST /api/library`»).
   */
  async create(
    actor: LibraryActor,
    body: CreateLibraryBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    let detail: RecordDetail;
    if (body.kind === 'plugin') {
      detail = await this.createPlugin(actor, body, facts);
    } else {
      const author = await this.records.viewerOf(actor.id);
      const result = await this.saving.save({
        scope: 'user',
        author,
        target: null,
        body,
        servers: facts.usableServers,
      });
      detail = await this.saving.savedDetail(
        result,
        author,
        actor,
        'user',
        facts,
      );
    }
    this.logger.info('library operation', {
      operation: 'create',
      actorId: actor.id,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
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
        throw httpError('RECORD_NAME_TAKEN', 'own');
      const created = present(
        await this.records.visibleOne(author, inserted.id),
        inserted.id,
      );
      await this.records.audit(author.id, 'library_create', null, created);
      return created;
    });
    return this.records.detail(plugin, author, actor, 'user', facts);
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
  async update(
    actor: LibraryActor,
    id: string,
    body: UpdateLibraryBody,
    facts: PanelServerFacts,
  ): Promise<RecordDetail> {
    if (body.kind === 'plugin') return this.release(actor, id, body, facts);
    const startedAt = Date.now();
    const author = await this.records.viewerOf(actor.id);
    const target = { id, version: body.version };
    const panel = isUuid(id) ? await this.records.panelOne(id) : undefined;
    const fields = { author, body, servers: facts.usableServers };
    const result = await this.saving.save(
      panel !== undefined && inPlugin(panel)
        ? { ...fields, scope: 'plugin', target, lead: actor }
        : { ...fields, scope: 'user', target },
    );
    const detail = await this.saving.savedDetail(
      result,
      author,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'update',
      actorId: actor.id,
      fromVersion: body.version,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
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
    const startedAt = Date.now();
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
        throw httpError('RECORD_REJECTED', decision.reason);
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
        throw httpError('RECORD_VERSION_CONFLICT');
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
    const detail = await this.records.detail(
      shown,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'release',
      actorId: actor.id,
      pluginId: id,
      fromVersion: body.version,
      outcome: 'ok',
      toVersion: detail.version,
      records:
        detail.kind === 'plugin' ? detail.content.records.length : undefined,
      servers:
        detail.kind === 'plugin' ? detail.content.servers.length : undefined,
      draftIncluded,
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /** The plugin a release body names; a plugin's body on any other record would change its kind (400). */
  private async releasedPlugin(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
  ): Promise<PluginRecord> {
    if (!viewer.active) throw notFound();
    const record = await this.records.changeableOr403(
      actor,
      viewer,
      id,
      'release',
    );
    if (!isPlugin(record)) throw kindChangedError();
    return record;
  }

  /**
   * The rollback of a plugin by its lead or of a personal app by its owner: the version with the highest number
   * below the active one becomes active, nothing is rebuilt or tried, the name, the description and the holders
   * stay; written with `library_rollback`. 404 — unseen, a record of another kind, or the first version is
   * active, 409 RECORD_VERSION_CONFLICT — `version` is no longer active, 403 RECORD_READ_ONLY.
   */
  async rollback(
    actor: LibraryActor,
    id: string,
    { version }: RollbackRecordBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const after = await this.db.transaction(async () => {
      const before = await this.rollbackSubject(actor, viewer, id);
      if (before.version !== version)
        throw httpError('RECORD_VERSION_CONFLICT');
      const target = rollbackTarget(
        await this.repository.recordVersions(before.id),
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
      const record = await this.reread(viewer, before);
      await this.records.audit(viewer.id, 'library_rollback', before, record);
      return record;
    });
    const shown = await this.leadView(viewer, after);
    const detail = await this.records.detail(
      shown,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'rollback',
      actorId: actor.id,
      fromVersion: version,
      outcome: 'ok',
      ...recordFields(detail),
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /** The plugin the actor leads or his own app; any other record he may change has no rollback (404). */
  private async rollbackSubject(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
  ): Promise<LibraryRecord> {
    if (!viewer.active) throw notFound();
    const record = await this.records.changeableOr403(
      actor,
      viewer,
      id,
      'rollback',
    );
    if (!isPlugin(record) && record.body.kind !== 'app') throw notFound();
    return record;
  }

  /** The plugin or the personal record just written, read again in the same transaction. */
  private async reread(
    viewer: LibraryViewer,
    record: LibraryRecord,
  ): Promise<LibraryRecord> {
    return present(
      isPlugin(record)
        ? await this.records.panelOne(record.id)
        : await this.records.visibleOne(viewer, record.id),
      record.id,
    );
  }

  /**
   * A record its lead removed from the plugin, put back (plugins KD-4): its deletion mark lifted, written with
   * `library_restore`. 404 — not a plugin's record, not deleted, or its plugin deleted; 403 RECORD_READ_ONLY; 409
   * RECORD_NAME_TAKEN `own` — a record of the plugin holds its name.
   */
  async restore(
    actor: LibraryActor,
    id: string,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const record = await this.db.transaction(async () => {
      const row = isUuid(id) ? await this.repository.findAny(id) : undefined;
      if (row?.pluginId == null) throw notFound();
      await this.ledPlugin(actor, viewer, row.pluginId, 'restore');
      if (row.deletedAt === null) throw notFound();
      if ((await this.repository.restore(id)) === 'name_taken')
        throw httpError('RECORD_NAME_TAKEN', 'own');
      const restored = present(await this.records.panelOne(id), id);
      await this.records.audit(viewer.id, 'library_restore', null, restored);
      return restored;
    });
    const detail = await this.records.detail(
      record,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'restore',
      actorId: actor.id,
      outcome: 'ok',
      ...recordFields(detail),
      pluginId: detail.plugin?.id ?? null,
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /**
   * The viewer turns a plugin on or off for himself (plugins KD-5, Flow 2): only a plugin his list holds — one he
   * owns or holds — else 404. The enablement row is inserted or deleted with `library_enable`; the same value again
   * changes nothing. The row does not depend on the holders, so it outlives the end and the return of a share.
   */
  async setEnabled(
    actor: LibraryActor,
    id: string,
    { enabled }: PluginEnabled,
  ): Promise<PluginEnabled> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    await this.db.transaction(async () => {
      const plugin = await this.records.visibleOr404(viewer, id);
      if (!isPlugin(plugin)) throw notFound();
      if (plugin.enabled === enabled) return;
      if (enabled) await this.repository.enablePlugin(viewer.id, plugin.id);
      else await this.repository.disablePlugin(viewer.id, plugin.id);
      await this.records.audit(viewer.id, 'library_enable', plugin, plugin, {
        enabled,
      });
    });
    this.logger.info('library operation', {
      operation: 'enable',
      viewerId: actor.id,
      pluginId: id,
      enabled,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return { enabled };
  }

  /**
   * PUT /api/library/:id/audience: who a personal record or a plugin is shared with (design-library KD-10, Invariant
   * 7), read, decided and written with `library_audience` in one transaction; the version stays. 404 — unseen, 403
   * RECORD_READ_ONLY — not the owner of the personal record and not the lead of the plugin, a system record or a
   * record of a plugin, 403 ADMIN_REQUIRED — a non-administrator changed "all" or the roles, 422 `holder_not_found`.
   */
  async setAudience(
    actor: LibraryActor,
    id: string,
    body: RecordAudienceBody,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const { before, after } = await this.db.transaction(async () => {
      const target = await this.audienceTarget(actor, viewer, id);
      const [existing, everyoneRoleId] = await Promise.all([
        this.identity.existing(body),
        this.roles.builtinId('everyone'),
      ]);
      const decision = decideAudience({
        isAdmin: actor.isAdmin,
        current: {
          everyone: target.holders.everyone,
          roleIds: target.holders.roles.map((role) => role.id),
          userIds: target.holders.users.map((user) => user.id),
        },
        body,
        existingRoleIds: existing.roleIds,
        existingUserIds: existing.userIds,
        everyoneRoleId,
      });
      if (decision.kind === 'admin_required') throw httpError('ADMIN_REQUIRED');
      if (decision.kind === 'refused')
        throw httpError('RECORD_REJECTED', decision.reason);
      await this.repository.replaceHolders(target.id, decision.holders);
      const record = await this.reread(viewer, target);
      await this.records.audit(viewer.id, 'library_audience', target, record);
      return { before: target, after: record };
    });
    const shown = await this.leadView(viewer, after);
    const detail = await this.records.detail(
      shown,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'audience',
      actorId: actor.id,
      recordId: id,
      by: actor.isAdmin ? 'admin' : isPlugin(before) ? 'lead' : 'owner',
      everyone: body.everyone,
      roles: body.roleIds.length,
      users: body.userIds.length,
      outcome: 'ok',
      rolesBefore: before.holders.roles.length,
      usersBefore: before.holders.users.length,
      everyoneBefore: before.holders.everyone,
      durationMs: Date.now() - startedAt,
    });
    return detail;
  }

  /**
   * The record whose holders the actor may set (KD-10): a plugin he leads, or his own personal record; a record of
   * a plugin, a system record and one he only holds — 403 RECORD_READ_ONLY; unseen — 404.
   */
  private async audienceTarget(
    actor: LibraryActor,
    viewer: LibraryViewer,
    id: string,
  ): Promise<LibraryRecord> {
    if (!viewer.active) throw notFound();
    const record = await this.records.changeableOr403(
      actor,
      viewer,
      id,
      'audience',
    );
    if (record.plugin !== null) throw readOnly();
    return record;
  }

  /**
   * POST /api/library/:id/copy (Flow 3): a personal copy for the viewer — a new agent whose version 1 is
   * made from the source's active version; the original stays. With `pluginId` (plugins KD-9) the viewer's own
   * personal record (else 404) goes into a plugin he leads (else 403 RECORD_READ_ONLY, unseen — 404): owned by the
   * plugin's owner, named as the source (taken in the plugin — 409 `own`), naming only the plugin's and the
   * built-in records.
   */
  async copy(
    actor: LibraryActor,
    id: string,
    { language, pluginId }: CopyRecordBody,
    facts: ServerFacts,
  ): Promise<CopyResult> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const source = await this.records.visibleOr404(viewer, id);
    // A plugin is no record to copy: a copy would be a plugin made without the right to lead plugins. Neither is an app.
    if (source.body.kind === 'plugin' || source.body.kind === 'app')
      throw notFound();
    if (pluginId !== undefined && !isPersonalOf(source, viewer.id))
      throw notFound();
    const plugin =
      pluginId === undefined
        ? undefined
        : await this.ledPlugin(actor, viewer, pluginId, 'copy');
    const [
      allowedModels,
      defaultModel,
      agentIds,
      skills,
      ownNames,
      builtinNames,
    ] = await Promise.all([
      this.records.allowedModelIds(viewer.id),
      this.access.defaultChatModel(),
      this.records.nameableAgentIds(viewer, source.body, plugin?.id),
      contentSkills(source.body).length === 0
        ? []
        : this.records.attachableSkills(
            viewer,
            placeOf({ ownerId: viewer.id, pluginId: plugin?.id ?? null }),
          ),
      // A copy into a plugin is named as its source, so the names of the personal copy do not matter.
      plugin === undefined ? this.repository.names({ ownerId: viewer.id }) : [],
      plugin === undefined ? this.repository.names('builtin') : [],
    ]);
    const plan = planCopy({
      name: source.name,
      body: source.body,
      takenNames: [...ownNames, ...builtinNames],
      usableServers: facts.usableServers,
      allowedModels,
      defaultModel,
      visibleAgentIds: agentIds,
      attachableSkills: skills,
      language,
    });
    const ownerId = plugin === undefined ? viewer.id : plugin.ownerId;
    // A plugin is always created with its owner (KD-2): one without is broken data.
    if (ownerId === null) throw new Error(`plugin ${pluginId} has no owner`);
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
        throw httpError('RECORD_NAME_TAKEN', 'own');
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
    const record = await this.records.detail(
      copied,
      viewer,
      actor,
      'user',
      facts,
    );
    this.logger.info('library operation', {
      operation: 'copy',
      actorId: actor.id,
      pluginId,
      language,
      outcome: 'ok',
      ...recordFields(record),
      copiedFrom: id,
      droppedReferences: plan.removedAgents.length + plan.removedSkills.length,
      durationMs: Date.now() - startedAt,
    });
    return {
      record,
      removedServers: plan.removedServers,
      replacedModels: plan.replacedModels,
      removedAgents: plan.removedAgents,
      removedSkills: plan.removedSkills,
    };
  }

  /**
   * DELETE /api/library/:id: the owner's own record, or a plugin or a record of one by the one who leads it,
   * marked deleted (KD-7; plugins KD-4: recipients lose a plugin's records at once, a removed record with the next
   * release). 404, 403 RECORD_READ_ONLY.
   */
  async delete(actor: LibraryActor, id: string): Promise<void> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(actor.id);
    const record = await this.db.transaction(async () => {
      const found = await this.records.changeableOr403(
        actor,
        viewer,
        id,
        'delete',
      );
      await this.records.deleteChecked(actor.id, found);
      return found;
    });
    this.logger.info('library operation', {
      operation: 'delete',
      actorId: actor.id,
      outcome: 'ok',
      ...recordFields({ ...record, kind: record.body.kind }),
      pluginId: record.plugin?.id ?? null,
      durationMs: Date.now() - startedAt,
    });
  }

  /**
   * GET /api/library/choices: the servers usable to the user, the model of a new record — the
   * replacement of Flow 3 applied to the default chat model: itself when allowed, else the first
   * allowed, else itself; `null` while none is chosen (KD-5) — and "Maximum steps" of a new record
   * from the library's settings.
   */
  async choices(
    actor: LibraryActor,
    facts: ServerFacts,
  ): Promise<LibraryChoices> {
    const startedAt = Date.now();
    const [allowedModels, defaultModel, settings] = await Promise.all([
      this.records.allowedModelIds(actor.id),
      this.access.defaultChatModel(),
      this.settings.read('library_settings'),
    ]);
    this.logger.info('library operation', {
      operation: 'choices',
      viewerId: actor.id,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return {
      servers: [...facts.usableServers].sort(),
      defaultModel:
        defaultModel === null
          ? null
          : replaceModel(defaultModel, { allowedModels, defaultModel }),
      defaultMaxTurns: settings.value.defaultMaxTurns,
    };
  }

  /**
   * The access rule of /api/library/:id/memory (self-learning design-memory.md KD-5; plugins design-plugins.md,
   * KD-7): open to the author of a personal deep agent, to an admin on a built-in one, and to the lead of a
   * plugin's one (`leadsPlugin`), which is read in the panel. A deep agent neither visible nor opened by the
   * panel, missing, or an agent — 404 RECORD_NOT_FOUND; visible but not open — 403 MEMORY_FORBIDDEN, as for a
   * plugin's recipient. Writes nothing.
   */
  async memoryTarget(
    actor: LibraryActor,
    recordId: string,
  ): Promise<MemoryTarget> {
    const startedAt = Date.now();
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
      throw httpError('MEMORY_FORBIDDEN');
    this.logger.info('library operation', {
      operation: 'memory_target',
      viewerId: actor.id,
      recordId,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return {
      agentId: record.id,
      selfLearning: record.body.content.selfLearning,
    };
  }

  /**
   * The deep agent of /api/library/:id/training (self-learning design-training.md, KD-8; plugins
   * design-plugins.md, KD-7): the one the actor sees, or one in the panel for a holder of the right to train any
   * agent and for the lead of a plugin's agent — then in its active version, the draft a training's version
   * replaces. Missing, deleted, invisible, not a deep agent — 404 RECORD_NOT_FOUND. Whether the actor may train
   * it is `canTrain`'s. Writes nothing.
   */
  async trainingTarget(
    actor: LibraryActor & { readonly trainAny: boolean },
    recordId: string,
  ): Promise<TrainingTarget> {
    const startedAt = Date.now();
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
    this.logger.info('library operation', {
      operation: 'training_target',
      viewerId: actor.id,
      recordId,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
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
  }

  // ---------- For the runtime part ----------

  /** The record to start, as the viewer sees it; `null` for an invisible, deleted or missing one. */
  async resolve(
    viewerId: string,
    recordId: string,
  ): Promise<ResolvedRecord | null> {
    const startedAt = Date.now();
    const record = await this.records.visibleOne(
      await this.records.viewerOf(viewerId),
      recordId,
    );
    const resolved =
      record === undefined ? null : resolvedRecord(record, viewerId);
    this.logger.info('library operation', {
      operation: 'resolve',
      viewerId,
      recordId,
      outcome: resolved === null ? 'not_found' : 'ok',
      ...(resolved === null ? {} : recordFields(resolved)),
      durationMs: Date.now() - startedAt,
    });
    return resolved;
  }

  /**
   * The default agent with this key and its active version, without a visibility check: it exists always
   * (data-model design-agents.md, port `RecordLibrary`). A missing one is a broken database.
   */
  async resolveBuiltin(builtinKey: BuiltinKey): Promise<ResolvedAgent> {
    const startedAt = Date.now();
    const record = await this.records.builtin(builtinKey);
    if (record === undefined)
      throw new Error(`The default agent ${builtinKey} is missing`);
    // No viewer: a default agent is a system one, nobody's own.
    const resolved = resolvedRecord(record, null);
    if (!isStartable(resolved))
      throw new Error(`The default agent ${builtinKey} is a skill`);
    this.logger.info('library operation', {
      operation: 'resolve_builtin',
      builtinKey,
      outcome: 'ok',
      ...recordFields(resolved),
      durationMs: Date.now() - startedAt,
    });
    return resolved;
  }

  /**
   * A version by its id with its agent's id and kind and the parsed content, without a visibility check:
   * a conversation reads the version it started on, whose visibility its start checked (KD-6). A missing
   * one is a broken database: a conversation's version is kept by its foreign key.
   */
  async version(versionId: string): Promise<AgentVersion> {
    const startedAt = Date.now();
    const row = isUuid(versionId)
      ? await this.repository.findVersion(versionId)
      : undefined;
    if (row === undefined)
      throw new Error(`Agent version ${versionId} is missing`);
    const body = recordBody(row.kind, row.content);
    // A skill never starts, so no run is on a skill's version (agent-guidance KD-5).
    if (!isStartable(body))
      throw new Error(`Agent version ${versionId} is a skill's`);
    this.logger.info('library operation', {
      operation: 'version',
      versionId,
      outcome: 'ok',
      agentId: row.agentId,
      kind: body.kind,
      number: row.number,
      durationMs: Date.now() - startedAt,
    });
    return {
      id: row.id,
      agentId: row.agentId,
      number: row.number,
      personalOwnerId: row.pluginId === null ? row.ownerId : null,
      ...body,
    };
  }

  /**
   * The skill versions with these ids in the order of `versionIds`, in one read without a visibility check:
   * the caller checks the pairs against its own list, and a version never changes. An id of another kind
   * gives nothing.
   */
  async skills(versionIds: readonly string[]): Promise<SkillVersion[]> {
    const startedAt = Date.now();
    const rows = await this.repository.findVersions(versionIds);
    const skills = versionIds.flatMap((id) => {
      const row = rows.find((candidate) => candidate.id === id);
      if (row === undefined) return [];
      const body = recordBody(row.kind, row.content);
      return body.kind === 'skill'
        ? [
            {
              id: row.id,
              recordId: row.agentId,
              name: row.name,
              description: row.description,
              ownerId: row.ownerId,
              draft: row.activeVersionId === null,
              number: row.number,
              ...body,
            },
          ]
        : [];
    });
    this.logger.info('library operation', {
      operation: 'skills',
      listed: versionIds.length,
      outcome: 'ok',
      count: skills.length,
      durationMs: Date.now() - startedAt,
    });
    return skills;
  }

  /**
   * The skills the viewer may preload into this agent by the editor's rule, each with the version a new pair
   * pins; an agent that is gone takes none.
   */
  async attachableSkills(
    viewerId: string,
    agentId: string,
  ): Promise<AttachableSkill[]> {
    const startedAt = Date.now();
    const agent = await this.repository.findAny(agentId);
    const skills =
      agent === undefined
        ? []
        : await this.records.attachableSkills(
            await this.records.viewerOf(viewerId),
            placeOf(agent),
          );
    this.logger.info('library operation', {
      operation: 'attachable_skills',
      viewerId,
      agentId,
      outcome: agent === undefined ? 'not_found' : 'ok',
      recordIds: skills.map((skill) => skill.recordId),
      durationMs: Date.now() - startedAt,
    });
    return skills;
  }

  /** Every record the viewer sees, without content: the list of the main chat. */
  async listVisible(viewerId: string): Promise<RecordHeader[]> {
    const startedAt = Date.now();
    const viewer = await this.records.viewerOf(viewerId);
    const records = await this.records.visible(viewer);
    // An agent needs no plugin as a record (plugins KD-3): only its records, named `plugin:name`.
    const headers = records
      .filter((record) => record.body.kind !== 'plugin')
      .map((record) => recordHeader(record, viewerId));
    this.logger.info('library operation', {
      operation: 'list_visible',
      viewerId,
      outcome: 'ok',
      count: headers.length,
      durationMs: Date.now() - startedAt,
    });
    return headers;
  }
}
