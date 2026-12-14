import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type LogFields, type Logger } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  isStartable,
  pinnedRecordIds,
  LibraryRecordCardSchema,
  type LibraryRecordCard,
  type RecordBody,
} from '@overture-os/contracts';
import { AgentsRepository } from '@overture-os/db';
import { IdentityDirectory } from '../../identity/identity-directory';
import { LibraryRecords, recordFields } from '../records/library-records';
import { LibrarySave } from '../records/library-save';
import type {
  ChatChange,
  ChatContext,
  ChatRecordInput,
  ChatRefusal,
  ChatRefusalCode,
  ChatReview,
  ChatSaveResult,
  LibraryRecord,
  PanelServerFacts,
  Refused,
  SaveBody,
  SaveRequest,
  SaveResult,
} from '../library.types';
import { isPersonalOf } from '../records/plugin-rules';
import { chatRecordOf, type ChatRecord } from '../records/record-listing';
import { hasHolders } from '../records/record-view';
import { decideDelete, type RefusedField } from '../records/save-rules';

function chatRefused(
  refusal: ChatRefusalCode,
  field?: RefusedField,
): ChatRefusal {
  return {
    outcome: 'refused',
    refusal,
    ...(field === undefined ? {} : { field }),
  };
}

/** A refusal of the save rules, with the servers the request could choose from. */
function chatRefusedBy(refused: Refused, request: SaveRequest): ChatRefusal {
  if (refused.refusal === 'program_invalid')
    throw new Error('a chat change saved an app, which the chat never does');
  return {
    ...chatRefused(refused.refusal, refused.field),
    allowedServers: request.servers,
  };
}

function chatSaved(result: SaveResult, request: SaveRequest): ChatSaveResult {
  return result.outcome === 'refused'
    ? chatRefusedBy(result, request)
    : {
        outcome: 'saved',
        recordId: result.record.id,
        version: result.record.version,
      };
}

function chatOutcomeFields(result: ChatReview | ChatSaveResult): LogFields {
  return result.outcome === 'refused'
    ? {
        outcome: 'refused',
        reason: result.refusal,
        path: result.field?.path ?? null,
      }
    : { outcome: result.outcome };
}

/** The refusal of a system record created by a user who is not an administrator; its text names `system`. */
const SYSTEM_CREATE_REFUSAL = chatRefused('admin_only', {
  path: 'system',
  values: [],
});

/**
 * The record a chat change may change (Invariant 4; plugins design-plugins.md; deep-agents KD-3): the user's own
 * record, and a system one for an administrator; missing or not seen is `not_found`, a system one for anyone else
 * `admin_only`, any other — a colleague's, a plugin's — `read_only`, the user's own one with holders — `shared`
 * (design-library KD-10).
 */
export function chatScope<
  Target extends Parameters<typeof isPersonalOf>[0] &
    Parameters<typeof hasHolders>[0],
>(
  record: Target | undefined,
  context: Pick<ChatContext, 'isAdmin'> & {
    readonly viewer: { readonly id: string };
  },
): ChatRefusal | { readonly outcome: 'allowed'; readonly record: Target } {
  if (record === undefined) return chatRefused('not_found');
  if (record.ownerId === null)
    return context.isAdmin
      ? { outcome: 'allowed', record }
      : chatRefused('admin_only');
  if (!isPersonalOf(record, context.viewer.id)) return chatRefused('read_only');
  if (hasHolders(record)) return chatRefused('shared');
  return { outcome: 'allowed', record };
}

/** The scope a chat change of a record saves in: a system record goes through the panel's choices. */
function saveScopeOf(record: LibraryRecord): 'system' | 'user' {
  return record.ownerId === null ? 'system' : 'user';
}

/**
 * The record with the fields the chat never sets (KD-2; agent-guidance KD-5): the skill pairs of `previous`, and a
 * deep agent's self-learning flag, scripts and procedures of `previous`; none, off and none on a create.
 */
function withKeptFields(
  record: ChatRecordInput,
  previous: RecordBody | null,
): ChatRecordInput {
  const { body } = record;
  const skills =
    previous !== null && isStartable(previous) ? previous.content.skills : [];
  if (body.kind === 'agent')
    return {
      ...record,
      body: { kind: 'agent', content: { ...body.content, skills } },
    };
  const { selfLearning, scripts, procedures } =
    previous?.kind === 'deep_agent'
      ? previous.content
      : { selfLearning: false, scripts: [], procedures: [] };
  return {
    ...record,
    body: {
      kind: 'deep_agent',
      content: { ...body.content, selfLearning, scripts, procedures, skills },
    },
  };
}

/** A chat edit that breaks a kept script or procedure reference, by the content's own rule. */
function keptContentRefusal(record: ChatRecordInput): ChatRefusal | undefined {
  const { body } = record;
  if (body.kind !== 'deep_agent') return undefined;
  const issues =
    DeepAgentContentSchema.safeParse(body.content).error?.issues ?? [];
  // The tool's schema checked the rest of the content: any other issue here is a defect.
  const other = issues.find(({ path }) => {
    const keptScript = path[0] === 'scripts' && path[2] === 'owner';
    return path[0] !== 'procedures' && !keptScript;
  });
  if (other !== undefined)
    throw new Error(
      `Unexpected deep agent content issue at ${other.path.join('.')}`,
    );
  const [issue] = issues;
  if (issue === undefined) return undefined;
  if (issue.path[0] === 'procedures') {
    return chatRefused('procedure_reference', {
      path: issue.path.join('.'),
      values: [issue.message],
    });
  }
  const owner = body.content.scripts[Number(issue.path[1])]?.owner;
  return chatRefused('script_owner', {
    path: issue.path.join('.'),
    values: owner == null ? [] : [owner],
  });
}

/** The content of a `library.record` card (design-library.md, Contract Definitions). */
function libraryRecordCard(card: {
  readonly action: LibraryRecordCard['action'];
  readonly recordId: string;
  readonly next: ChatRecordInput | null;
  readonly previous: LibraryRecord | null;
  /** On create the `system` argument; on edit and delete whether the record is a system one. */
  readonly system: boolean;
}): LibraryRecordCard {
  const { next, previous } = card;
  const kind = next?.body.kind ?? previous?.body.kind;
  return LibraryRecordCardSchema.parse({
    action: card.action,
    recordId: card.recordId,
    kind,
    system: card.system,
    next: next && {
      name: next.name,
      description: next.description,
      content: next.body.content,
    },
    previous: previous && {
      name: previous.name,
      description: previous.description,
      content: previous.body.content,
      version: previous.version,
    },
  });
}

/** The record an approved card saves; `null` on delete. */
function cardRecordOf(card: LibraryRecordCard): ChatRecordInput | null {
  if (card.kind === 'agent') {
    const { next } = card;
    return (
      next && {
        name: next.name,
        description: next.description,
        body: { kind: 'agent', content: next.content },
      }
    );
  }
  const { next } = card;
  return (
    next && {
      name: next.name,
      description: next.description,
      body: { kind: 'deep_agent', content: next.content },
    }
  );
}

/**
 * The library for the record tools of the main chat (deep-agents KD-3): the records the chat may read,
 * the check before the card and the save of an approved card. Rights and rules are those of the
 * user's save (`LibrarySave`).
 */
@Injectable()
export class LibraryChatService {
  constructor(
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
    private readonly repository: AgentsRepository,
    private readonly identity: IdentityDirectory,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * The facts a chat call is decided with, read outside any transaction: who the user is now, the
   * servers he may use and the models he may choose, and for an administrator the registry and the catalogue
   * a built-in record chooses from. The save runs in the step's transaction, which must not wait on other
   * reads (design-access.md KD-4).
   */
  async chatContext(
    userId: string,
    servers: PanelServerFacts,
  ): Promise<ChatContext> {
    const [viewer, allowedModels, { isAdmin }] = await Promise.all([
      this.records.viewerOf(userId),
      this.records.allowedModelIds(userId),
      this.identity.rightsOf(userId),
    ]);
    const catalogueModels = isAdmin
      ? await this.records.catalogueModelIds()
      : [];
    return { viewer, servers, allowedModels, isAdmin, catalogueModels };
  }

  /** `list_records`: the records the user sees. */
  async chatRecords(context: ChatContext): Promise<ChatRecord[]> {
    const { viewer } = context;
    const startedAt = Date.now();
    const records = (await this.records.visible(viewer)).flatMap(
      (record) => chatRecordOf(record, viewer.id) ?? [],
    );
    this.logger.info('library operation', {
      operation: 'chat_list',
      viewerId: viewer.id,
      outcome: 'ok',
      count: records.length,
      durationMs: Date.now() - startedAt,
    });
    return records;
  }

  /** `read_record`: a record the chat may read — an app among them — or `null`: missing or not seen, answered alike. */
  async chatRecord(
    context: ChatContext,
    recordId: string,
  ): Promise<ChatRecord | null> {
    const startedAt = Date.now();
    const target = await this.records.visibleOne(context.viewer, recordId);
    const record =
      target === undefined ? null : chatRecordOf(target, context.viewer.id);
    this.logger.info('library operation', {
      operation: 'chat_read',
      viewerId: context.viewer.id,
      recordId,
      outcome: record === null ? 'not_found' : 'ok',
      ...(record === null ? {} : recordFields(record)),
      durationMs: Date.now() - startedAt,
    });
    return record;
  }

  /**
   * The check before the card (Flow 1): the rights to the record and the rules of its content, without a
   * write. The card names the record — on create the id chosen now — and the version the user sees.
   */
  async reviewChatChange(
    context: ChatContext,
    change: ChatChange,
  ): Promise<ChatReview> {
    const startedAt = Date.now();
    const review = await this.reviewed(context, change);
    this.logger.info('library operation', {
      operation: 'chat_review',
      actorId: context.viewer.id,
      isAdmin: context.isAdmin,
      action: change.action,
      recordId: change.action === 'create' ? null : change.recordId,
      ...chatOutcomeFields(review),
      durationMs: Date.now() - startedAt,
    });
    return review;
  }

  /**
   * The save of an approved card in the step's transaction (Invariant 3): the same
   * checks run again on the version the card showed — another version is `version_conflict` — and the
   * record's version and its audit event are written at a savepoint of the step's transaction. The
   * self-learning flag and the scripts are the stored ones on an edit, off and none on a create (KD-2).
   */
  async saveChatChange(
    context: ChatContext,
    card: LibraryRecordCard,
  ): Promise<ChatSaveResult> {
    const startedAt = Date.now();
    const saved = await this.savedFromCard(context, card);
    this.logger.info('library operation', {
      operation: 'chat_save',
      actorId: context.viewer.id,
      isAdmin: context.isAdmin,
      action: card.action,
      recordId: card.recordId,
      fromVersion: card.previous?.version ?? null,
      ...chatOutcomeFields(saved),
      durationMs: Date.now() - startedAt,
    });
    return saved;
  }

  private async reviewed(
    context: ChatContext,
    change: ChatChange,
  ): Promise<ChatReview> {
    if (change.action === 'create') {
      const { system } = change;
      if (system && !context.isAdmin) return SYSTEM_CREATE_REFUSAL;
      const next = withKeptFields(change.record, null);
      const request = this.chatSaveRequest(
        context,
        null,
        next,
        system ? 'system' : 'user',
      );
      const check = await this.saving.checkSave(request);
      if (check.outcome === 'refused') return chatRefusedBy(check, request);
      return {
        outcome: 'card',
        card: libraryRecordCard({
          action: 'create',
          recordId: randomUUID(),
          next,
          previous: null,
          system,
        }),
      };
    }
    const target = await this.chatTarget(context, change.recordId);
    const scope = chatScope(target, context);
    if (scope.outcome === 'refused') return scope;
    const { record: previous } = scope;
    if (change.action === 'delete') {
      const deletion = decideDelete(previous);
      if (deletion.kind === 'refused') return chatRefused(deletion.reason);
      return {
        outcome: 'card',
        card: libraryRecordCard({
          action: 'delete',
          recordId: previous.id,
          next: null,
          previous,
          system: previous.ownerId === null,
        }),
      };
    }
    const next = withKeptFields(change.record, previous.body);
    const ownerless = keptContentRefusal(next);
    if (ownerless !== undefined) return ownerless;
    const request = this.chatSaveRequest(
      context,
      previous,
      next,
      saveScopeOf(previous),
    );
    const check = await this.saving.checkSave(request);
    if (check.outcome === 'refused') return chatRefusedBy(check, request);
    return {
      outcome: 'card',
      card: libraryRecordCard({
        action: 'edit',
        recordId: previous.id,
        next,
        previous,
        system: previous.ownerId === null,
      }),
    };
  }

  private async savedFromCard(
    context: ChatContext,
    card: LibraryRecordCard,
  ): Promise<ChatSaveResult> {
    const next = cardRecordOf(card);
    if (card.action === 'create') {
      if (next === null)
        throw new Error(`create card of record ${card.recordId} has no record`);
      const { system } = card;
      if (system && !context.isAdmin) return SYSTEM_CREATE_REFUSAL;
      const request = this.chatSaveRequest(
        context,
        null,
        withKeptFields(next, null),
        system ? 'system' : 'user',
      );
      return chatSaved(
        await this.saving.save({ ...request, newId: card.recordId }),
        request,
      );
    }
    if (card.previous === null)
      throw new Error(
        `${card.action} card of record ${card.recordId} has no previous version`,
      );
    if (!(await this.repository.exists(card.recordId)))
      return chatRefused('not_found');
    const target = await this.chatTarget(context, card.recordId);
    const scope = chatScope(target, context);
    if (scope.outcome === 'refused') return scope;
    const { record: current } = scope;
    if (current.version !== card.previous.version)
      return chatRefused('version_conflict');
    if (card.action === 'delete') {
      await this.records.deleteChecked(context.viewer.id, current);
      return { outcome: 'saved', recordId: current.id, version: null };
    }
    if (next === null)
      throw new Error(`edit card of record ${card.recordId} has no record`);
    const kept = withKeptFields(next, current.body);
    const ownerless = keptContentRefusal(kept);
    if (ownerless !== undefined) return ownerless;
    const request = this.chatSaveRequest(
      context,
      current,
      kept,
      saveScopeOf(current),
    );
    return chatSaved(await this.saving.save(request), request);
  }

  /**
   * The record a chat call names: one the user sees. Missing, not seen — another user's private record
   * among them — a skill, and an id that is not a UUID answer alike, so the chat learns nothing of a record it
   * cannot see (agent-guidance KD-5).
   */
  private async chatTarget(
    context: ChatContext,
    recordId: string,
  ): Promise<LibraryRecord | undefined> {
    const record = await this.records.visibleOne(context.viewer, recordId);
    return record !== undefined && isStartable(record.body)
      ? record
      : undefined;
  }

  /**
   * The save request of a chat change: in the `user` scope the user's choices, in the `system` one — a system
   * record edited, or a create with `system` — the panel's: the MCP registry and the catalogue (`LibraryPanelService`).
   */
  private chatSaveRequest(
    context: ChatContext,
    previous: LibraryRecord | null,
    record: ChatRecordInput,
    scope: 'system' | 'user',
  ): SaveRequest {
    const author = context.viewer;
    // The save pins the skills again by their record ids: one the author still sees moves to its current version.
    const { kind, content } = record.body;
    const text = { name: record.name, description: record.description };
    const skills = pinnedRecordIds(content.skills);
    const body: SaveBody =
      kind === 'agent'
        ? { ...text, kind, content: { ...content, skills } }
        : { ...text, kind, content: { ...content, skills } };
    const target = previous && { id: previous.id, version: previous.version };
    if (scope === 'system')
      return {
        scope: 'system',
        author,
        target,
        body,
        servers: context.servers.registryServers,
        models: context.catalogueModels,
      };
    return {
      scope: 'user',
      author,
      target,
      ...(previous === null ? {} : { seen: previous }),
      body,
      servers: context.servers.usableServers,
      models: context.allowedModels,
    };
  }
}
