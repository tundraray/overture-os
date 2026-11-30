import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { LogFields } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  isStartable,
  LibraryRecordCardSchema,
  type LibraryRecordCard,
  type RecordBody,
} from '@overture-os/contracts';
import { AgentsRepository } from '@overture-os/db';
import { isUuid } from '../../common/is-uuid';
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
  Refused,
  SaveRequest,
  SaveResult,
  ServerFacts,
} from '../library.types';
import { isPersonalOf } from '../records/plugin-rules';
import { contentSkills } from '../records/record-content';
import { chatRecordOf, type ChatRecord } from '../records/record-listing';
import type { RefusedField } from '../records/save-rules';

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

/**
 * The record a chat change may change (Invariant 4; plugins design-plugins.md): only
 * the employee's own record; missing or not seen is `not_found`, any other — a colleague's, a system one — is
 * `read_only`.
 */
function chatScope(
  record: LibraryRecord | undefined,
  context: ChatContext,
):
  | ChatRefusal
  | { readonly outcome: 'allowed'; readonly record: LibraryRecord } {
  if (record === undefined) return chatRefused('not_found');
  if (!isPersonalOf(record, context.viewer.id)) return chatRefused('read_only');
  return { outcome: 'allowed', record };
}

/**
 * The record with the fields the chat never sets (KD-2; agent-guidance KD-5): the skills of `previous`, and a
 * deep agent's self-learning flag and scripts of `previous`; none, off and none on a create.
 */
function withKeptFields(
  record: ChatRecordInput,
  previous: RecordBody | null,
): ChatRecordInput {
  const { body } = record;
  const skills = previous === null ? [] : [...contentSkills(previous)];
  if (body.kind === 'agent')
    return {
      ...record,
      body: { kind: 'agent', content: { ...body.content, skills } },
    };
  const { selfLearning, scripts } =
    previous?.kind === 'deep_agent'
      ? previous.content
      : { selfLearning: false, scripts: [] };
  return {
    ...record,
    body: {
      kind: 'deep_agent',
      content: { ...body.content, selfLearning, scripts, skills },
    },
  };
}

/** A chat edit that leaves a kept script without its owner, by the content's own rule (KD-2). */
function scriptOwnerRefusal(record: ChatRecordInput): ChatRefusal | undefined {
  const { body } = record;
  if (body.kind !== 'deep_agent') return undefined;
  const issues =
    DeepAgentContentSchema.safeParse(body.content).error?.issues ?? [];
  // The tool's schema checked the rest of the content: any other issue here is a defect.
  const other = issues.find(
    ({ path }) => path[0] !== 'scripts' || path[2] !== 'owner',
  );
  if (other !== undefined)
    throw new Error(
      `Unexpected deep agent content issue at ${other.path.join('.')}`,
    );
  const [issue] = issues;
  if (issue === undefined) return undefined;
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
}): LibraryRecordCard {
  const { next, previous } = card;
  const kind = next?.body.kind ?? previous?.body.kind;
  return LibraryRecordCardSchema.parse({
    action: card.action,
    recordId: card.recordId,
    kind,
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
 * employee's save (`LibrarySave`).
 */
@Injectable()
export class LibraryChatService {
  constructor(
    private readonly records: LibraryRecords,
    private readonly saving: LibrarySave,
    private readonly repository: AgentsRepository,
  ) {}

  /**
   * The facts a chat call is decided with, read outside any transaction: who the employee is now, the
   * servers he may use and the models he may choose. The save runs in the step's transaction, which must not
   * wait on other reads (design-access.md KD-4).
   */
  async chatContext(
    employeeId: string,
    servers: ServerFacts,
  ): Promise<ChatContext> {
    const [viewer, allowedModels] = await Promise.all([
      this.records.viewerOf(employeeId),
      this.records.allowedModelIds(employeeId),
    ]);
    return { viewer, servers, allowedModels };
  }

  /** `list_records`: the records the employee sees. */
  chatRecords(context: ChatContext): Promise<ChatRecord[]> {
    const { viewer } = context;
    return this.records.logged(
      'chat_list',
      { viewerId: viewer.id },
      async () =>
        (await this.records.visible(viewer)).flatMap(
          (record) => chatRecordOf(record) ?? [],
        ),
      (records) => ({ count: records.length }),
    );
  }

  /** `read_record`: a record the chat may read, or `null` — missing or not seen, answered alike. */
  chatRecord(
    context: ChatContext,
    recordId: string,
  ): Promise<ChatRecord | null> {
    return this.records.logged(
      'chat_read',
      { viewerId: context.viewer.id, recordId },
      async () => {
        const record = await this.chatTarget(context, recordId);
        return record === undefined ? null : chatRecordOf(record);
      },
      (record) =>
        record === null ? { outcome: 'not_found' } : recordFields(record),
    );
  }

  /**
   * The check before the card (Flow 1): the rights to the record and the rules of its content, without a
   * write. The card names the record — on create the id chosen now — and the version the employee sees.
   */
  reviewChatChange(
    context: ChatContext,
    change: ChatChange,
  ): Promise<ChatReview> {
    return this.records.logged(
      'chat_review',
      {
        actorId: context.viewer.id,
        action: change.action,
        recordId: change.action === 'create' ? null : change.recordId,
      },
      () => this.reviewed(context, change),
      chatOutcomeFields,
    );
  }

  /**
   * The save of an approved card in the step's transaction (Invariant 3): the same
   * checks run again on the version the card showed — another version is `version_conflict` — and the
   * record's version and its audit event are written at a savepoint of the step's transaction. The
   * self-learning flag and the scripts are the stored ones on an edit, off and none on a create (KD-2).
   */
  saveChatChange(
    context: ChatContext,
    card: LibraryRecordCard,
  ): Promise<ChatSaveResult> {
    return this.records.logged(
      'chat_save',
      {
        actorId: context.viewer.id,
        action: card.action,
        recordId: card.recordId,
        fromVersion: card.previous?.version ?? null,
      },
      () => this.savedFromCard(context, card),
      chatOutcomeFields,
    );
  }

  private async reviewed(
    context: ChatContext,
    change: ChatChange,
  ): Promise<ChatReview> {
    if (change.action === 'create') {
      const next = withKeptFields(change.record, null);
      const request = this.chatSaveRequest(context, null, next);
      const check = await this.saving.checkSave(request);
      if (check.outcome === 'refused') return chatRefusedBy(check, request);
      return {
        outcome: 'card',
        card: libraryRecordCard({
          action: 'create',
          recordId: randomUUID(),
          next,
          previous: null,
        }),
      };
    }
    const target = await this.chatTarget(context, change.recordId);
    const scope = chatScope(target, context);
    if (scope.outcome === 'refused') return scope;
    const { record: previous } = scope;
    if (change.action === 'delete')
      return {
        outcome: 'card',
        card: libraryRecordCard({
          action: 'delete',
          recordId: previous.id,
          next: null,
          previous,
        }),
      };
    const next = withKeptFields(change.record, previous.body);
    const ownerless = scriptOwnerRefusal(next);
    if (ownerless !== undefined) return ownerless;
    const request = this.chatSaveRequest(context, previous, next);
    const check = await this.saving.checkSave(request);
    if (check.outcome === 'refused') return chatRefusedBy(check, request);
    return {
      outcome: 'card',
      card: libraryRecordCard({
        action: 'edit',
        recordId: previous.id,
        next,
        previous,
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
      const request = this.chatSaveRequest(
        context,
        null,
        withKeptFields(next, null),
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
    const ownerless = scriptOwnerRefusal(kept);
    if (ownerless !== undefined) return ownerless;
    const request = this.chatSaveRequest(context, current, kept);
    return chatSaved(await this.saving.save(request), request);
  }

  /**
   * The record a chat call names: one the employee sees. Missing, not seen — another employee's private record
   * among them — a skill, and an id that is not a UUID answer alike, so the chat learns nothing of a record it
   * cannot see (agent-guidance KD-5).
   */
  private async chatTarget(
    context: ChatContext,
    recordId: string,
  ): Promise<LibraryRecord | undefined> {
    if (!isUuid(recordId)) return undefined;
    const record = await this.records.visibleOne(context.viewer, recordId);
    return record !== undefined && isStartable(record.body)
      ? record
      : undefined;
  }

  /** The save request of a chat change: the employee's choices. */
  private chatSaveRequest(
    context: ChatContext,
    previous: LibraryRecord | null,
    record: ChatRecordInput,
  ): SaveRequest {
    return {
      scope: 'employee',
      author: context.viewer,
      target: previous && { id: previous.id, version: previous.version },
      body: {
        name: record.name,
        description: record.description,
        ...record.body,
      },
      servers: context.servers.usableServers,
      models: context.allowedModels,
    };
  }
}
