import { Injectable, type HttpException } from '@nestjs/common';

import {
  NEW_RECORD_OFFER_IN_CHAT,
  type RecordBody,
  type RecordDetail,
} from '@overture-os/contracts';
import { AgentsRepository, Db, type LibraryViewer } from '@overture-os/db';

import { httpError } from '../../common/api-error';
import { isUuid } from '../../common/is-uuid';
import { kindChangedError } from '../library.errors';
import type {
  LibraryActor,
  LibraryRecord,
  Refused,
  SaveBody,
  SaveCheck,
  SaveRequest,
  SaveResult,
  SaveScope,
  ServerFacts,
} from '../library.types';

import {
  LibraryRecords,
  notFound,
  placeOf,
  present,
  readOnly,
} from './library-records';
import { inPlugin, isPersonalOf, isShipped, leadsPlugin } from './plugin-rules';
import { bodySkills, pinnedContent } from './record-content';
import type { ViewContext } from './record-view';
import { decideSave, type SaveChoices, type SaveInput } from './save-rules';

type ViewScope = ViewContext['scope'];

/** Thrown inside a save transaction to roll it back; caught right outside it. */
class SaveRefused {
  constructor(
    readonly refusal: 'not_found' | 'version_conflict' | 'name_taken',
  ) {}
}

/** The HTTP answer of a refused save. */
function saveRefusalError({ refusal }: Refused): HttpException {
  switch (refusal) {
    case 'not_found':
      return notFound();
    case 'read_only':
      return readOnly();
    case 'version_conflict':
      return httpError('RECORD_VERSION_CONFLICT');
    case 'name_taken':
      return httpError('RECORD_NAME_TAKEN', 'own');
    case 'system_name':
      return httpError('RECORD_NAME_TAKEN', 'system');
    case 'invalid':
      return kindChangedError();
    default:
      return httpError('RECORD_REJECTED', refusal);
  }
}

/** A skill's body carries its auto-invocation (KD-3); an agent's save leaves the flag to the "Access" window. */
function offerInChatOf(body: SaveBody): boolean | undefined {
  return body.kind === 'skill' ? body.offerInChat : undefined;
}

/** The save of a record, shared by the user's routes, the panel's and the main chat (Flow 1). */
@Injectable()
export class LibrarySave {
  constructor(
    private readonly db: Db,
    private readonly records: LibraryRecords,
    private readonly repository: AgentsRepository,
  ) {}

  /**
   * The one save path of POST and PUT (user and panel) and of the chat's save (Flow 1): visibility →
   * the right to change → the rule → the versioned write and its audit event in one transaction. An edit
   * writes two rows (data-model design-agents.md, KD-2): a new version by the author, and the agent pointed
   * at it with its name and description, only while the version the edit started from is still active. A
   * refusal writes nothing. With no transaction open the write opens its own; inside the caller's
   * transaction it is a savepoint, so a refusal after a write rolls back only the save and the caller's
   * transaction goes on.
   */
  async save(request: SaveRequest): Promise<SaveResult> {
    const check = await this.checkSave(request);
    if (check.outcome === 'refused') return check;
    const { previous, content } = check;
    const write = (): Promise<LibraryRecord> =>
      previous === null
        ? this.insertSaved(request, content)
        : this.updateSaved(request, previous, content);
    try {
      const record = await this.db.savepoint(write);
      return { outcome: 'saved', record };
    } catch (error) {
      if (error instanceof SaveRefused)
        return { outcome: 'refused', refusal: error.refusal };
      throw error;
    }
  }

  /** The checks of {@link save} before its write; writes nothing, so the chat asks it before the card. */
  async checkSave(request: SaveRequest): Promise<SaveCheck> {
    // A disabled author sees no record, so whatever was written could not be read back (KD-2).
    if (!request.author.active)
      return { outcome: 'refused', refusal: 'not_found' };
    let previous: LibraryRecord | null = null;
    if (request.target !== null) {
      const { id } = request.target;
      const seen = request.scope === 'user' ? request.seen : undefined;
      const record =
        seen ??
        (isUuid(id)
          ? await this.readOne(request.scope, request.author, id)
          : undefined);
      if (record === undefined)
        return { outcome: 'refused', refusal: 'not_found' };
      const refusal = await this.changeRefusal(request, record);
      if (refusal !== null) return { outcome: 'refused', refusal };
      if (record.body.kind !== request.body.kind)
        return { outcome: 'refused', refusal: 'invalid' };
      previous = record;
    }
    const input = await this.saveInput(request, previous);
    const decision = decideSave(input);
    if (decision.kind === 'name_taken')
      return {
        outcome: 'refused',
        refusal: decision.reason === 'own' ? 'name_taken' : 'system_name',
        field: { path: decision.path, values: decision.values },
      };
    if (decision.kind === 'refused')
      return {
        outcome: 'refused',
        refusal: decision.reason,
        field: { path: decision.path, values: decision.values },
      };
    if (decision.kind === 'program_invalid')
      return {
        outcome: 'refused',
        refusal: 'program_invalid',
        problems: decision.problems,
      };
    return {
      outcome: 'allowed',
      previous,
      content: pinnedContent(
        request.body,
        input.choices.attachableSkills,
        previous?.body ?? null,
      ),
    };
  }

  /**
   * Whether the author may change the record he found: his own personal record (user), a built-in one
   * (system), a plugin's record of a plugin he leads (plugin, KD-7) — a holder who does not lead it gets
   * `read_only`, anyone else `not_found` (KD-8).
   */
  private async changeRefusal(
    request: SaveRequest,
    record: LibraryRecord,
  ): Promise<'read_only' | 'not_found' | null> {
    if (request.scope === 'plugin') {
      if (!inPlugin(record)) return 'not_found';
      if (leadsPlugin(request.lead, record)) return null;
      const seen = await this.records.visibleOne(request.author, record.id);
      return seen === undefined ? 'not_found' : 'read_only';
    }
    if (request.scope === 'user')
      return isPersonalOf(record, request.author.id) ? null : 'read_only';
    // The panel changes only a built-in record; a plugin's is led on the library's routes (plugins KD-8).
    if (isShipped(record)) return 'read_only';
    return record.ownerId === null ? null : 'not_found';
  }

  /**
   * The input of the save rule: other records' names, the author's choices, the agents he sees. A plugin's
   * record is named within its plugin and names only the plugin's and the built-in records; its servers and
   * models are the lead's as a user (plugins KD-2, KD-9).
   */
  private async saveInput(
    request: SaveRequest,
    previous: LibraryRecord | null,
  ): Promise<SaveInput> {
    const { scope, author, body } = request;
    const exceptId = previous?.id;
    const pluginId = scope === 'plugin' ? previous?.plugin?.id : undefined;
    const [ownNames, systemNames, agentIds, skills, allowedModels, chatModels] =
      await Promise.all([
        this.ownNames(request, exceptId, pluginId),
        scope === 'plugin'
          ? []
          : this.repository.names(
              'builtin',
              scope === 'system' ? exceptId : undefined,
            ),
        this.records.nameableAgentIds(author, body, pluginId),
        bodySkills(body).length === 0
          ? []
          : this.records.attachableSkills(
              author,
              placeOf({
                ownerId: scope === 'system' ? null : author.id,
                pluginId: pluginId ?? null,
              }),
            ),
        request.models ??
          (scope === 'system'
            ? undefined
            : this.records.allowedModelIds(author.id)),
        this.records.chatModels(),
      ]);
    // A system record chooses from the whole catalogue unless the request names the models.
    const models = allowedModels ?? chatModels.map((model) => model.id);
    const choices: SaveChoices =
      scope === 'system'
        ? {
            scope,
            registryServers: request.servers,
            catalogueModels: models,
            visibleAgentIds: agentIds,
            attachableSkills: skills,
          }
        : {
            scope: 'user',
            usableServers: request.servers,
            allowedModels: models,
            visibleAgentIds: agentIds,
            attachableSkills: skills,
          };
    return {
      name: body.name,
      body,
      previous: previous && {
        name: previous.name,
        body: previous.body,
        builtinKey: previous.builtinKey,
      },
      takenNames: { own: ownNames, system: systemNames },
      choices,
      toolLessModels: chatModels
        .filter((model) => !model.toolCalling)
        .map((model) => model.id),
    };
  }

  /** The names taken in the group the record is named in (KD-2): the author's own, or its plugin's records. */
  private ownNames(
    request: SaveRequest,
    exceptId: string | undefined,
    pluginId: string | undefined,
  ): Promise<string[]> | string[] {
    if (request.scope === 'system') return [];
    if (pluginId !== undefined)
      return this.repository.names({ pluginId }, exceptId);
    return this.repository.names({ ownerId: request.author.id }, exceptId);
  }

  private async insertSaved(
    request: SaveRequest,
    content: RecordBody['content'],
  ): Promise<LibraryRecord> {
    const { scope, author, body } = request;
    const inserted = await this.repository.insert({
      ...(request.newId === undefined ? {} : { id: request.newId }),
      // A system record has no owner (KD-11); the plugin scope always edits (`SaveRequest`).
      ownerId: scope === 'system' ? null : author.id,
      name: body.name,
      description: body.description,
      offerInChat: offerInChatOf(body) ?? NEW_RECORD_OFFER_IN_CHAT,
      kind: body.kind,
      content,
      authorId: author.id,
    });
    if (inserted.outcome === 'name_taken') throw new SaveRefused('name_taken');
    const record = present(
      await this.readOne(scope, author, inserted.id),
      inserted.id,
    );
    await this.records.audit(author.id, 'library_create', null, record);
    return record;
  }

  /**
   * Every refusal is thrown, so the savepoint rolls back the version it may have written: `name_taken`,
   * `number_taken` and a `stale` activation alike (DC-17).
   */
  private async updateSaved(
    request: SaveRequest,
    previous: LibraryRecord,
    content: RecordBody['content'],
  ): Promise<LibraryRecord> {
    const { scope, author, body } = request;
    const created = await this.repository.createVersion({
      agentId: previous.id,
      content,
      authorId: author.id,
    });
    if (created.outcome === 'number_taken')
      throw new SaveRefused('version_conflict');
    const activated = await this.repository.activateVersion({
      agentId: previous.id,
      versionId: created.id,
      expectedNumber: request.target?.version ?? previous.version,
      name: body.name,
      description: body.description,
      offerInChat: offerInChatOf(body),
    });
    if (activated === 'name_taken') throw new SaveRefused('name_taken');
    const current = await this.readOne(scope, author, previous.id);
    if (activated === 'stale')
      throw new SaveRefused(
        current === undefined ? 'not_found' : 'version_conflict',
      );
    const record = present(current, previous.id);
    await this.records.audit(author.id, 'library_update', previous, record);
    return record;
  }

  async savedDetail(
    result: SaveResult,
    author: LibraryViewer,
    actor: LibraryActor,
    scope: ViewScope,
    facts: ServerFacts,
  ): Promise<RecordDetail> {
    if (result.outcome === 'refused') throw saveRefusalError(result);
    return this.records.detail(result.record, author, actor, scope, facts);
  }

  /**
   * The one record a user route (visibility) or a panel route and a plugin's lead (panel condition, plugins
   * KD-8) may touch.
   */
  private readOne(
    scope: SaveScope,
    viewer: LibraryViewer,
    id: string,
  ): Promise<LibraryRecord | undefined> {
    return scope === 'user'
      ? this.records.visibleOne(viewer, id)
      : this.records.panelOne(id);
  }
}
