import { Injectable } from '@nestjs/common';
import { signalConversation } from '@overture-os/agents';
import {
  type ItemAudience,
  type ItemAudienceBody,
  ItemLevelSchema,
  SPACE_PAGE_SIZE,
  type SharedItemKind,
  SpaceItemSchema,
  type SpaceItem,
  type SpacePage,
  type SpaceQuery,
} from '@overture-os/contracts';
import {
  Db,
  DocumentsRepository,
  FilesRepository,
  RuntimeTasksRepository,
  type SharedSubject,
  type SpacePosition,
  SpaceRepository,
  type SpaceRow,
} from '@overture-os/db';
import { z } from 'zod';
import { AuditLog } from '../audit/audit-log';
import { apiError, httpError } from '../common/api-error';
import {
  CursorTimeSchema,
  decodeCursor,
  encodeCursor,
} from '../common/opaque-cursor';
import { personName } from '../common/person-name';
import { IdentityDirectory } from '../identity/identity-directory';
import { Audiences } from '../library/records/audiences';
import { ItemAccess, itemNotFound, liveThreadId } from './item-access';

const SpaceCursorSchema = z.strictObject({
  at: CursorTimeSchema,
  kind: z.enum(['document', 'file', 'app']),
  id: z.string(),
}) satisfies z.ZodType<SpacePosition>;

/** An item of the list as its viewer may see it: only the owner learns of the conversation. */
function toSpaceItem(row: SpaceRow): SpaceItem {
  return SpaceItemSchema.parse({
    ...row,
    updatedAt: new Date(row.updatedMs).toISOString(),
    owner: {
      id: row.ownerId,
      name: personName(row.ownerName, row.ownerEmail),
    },
    ...(row.kind === 'document' ? { id: Number(row.id) } : {}),
    ...(row.access === 'owner' ? { threadId: row.rootId } : {}),
  });
}

/** A document or a file its owner manages. */
interface OwnedItem {
  readonly kind: SharedItemKind;
  readonly id: string;
  readonly subject: SharedSubject;
  readonly title: string;
  readonly ownerId: string;
  readonly liveThreadId: string | null;
}

/** Who acts on an item. */
interface Actor {
  readonly id: string;
  readonly isAdmin: boolean;
}

/**
 * Space: a person's documents, files, pictures and apps from all his conversations, those others opened to him, and
 * what the owner of a document or a file does with it — its holders and its deletion.
 */
@Injectable()
export class SpaceService {
  constructor(
    private readonly db: Db,
    private readonly items: SpaceRepository,
    private readonly documents: DocumentsRepository,
    private readonly files: FilesRepository,
    /** The sender of the conversation's own events (`signalConversation`). */
    private readonly signals: RuntimeTasksRepository,
    private readonly access: ItemAccess,
    private readonly audiences: Audiences,
    private readonly identity: IdentityDirectory,
    private readonly auditLog: AuditLog,
  ) {}

  /** A portion of one group, last changed first, with the number of items of the whole group. */
  async list(
    viewerId: string,
    { group, filter, cursor }: SpaceQuery,
  ): Promise<SpacePage> {
    const after =
      cursor === undefined
        ? undefined
        : decodeCursor(cursor, SpaceCursorSchema, () =>
            httpError('INVALID_CURSOR'),
          );
    const viewer = await this.identity.viewerOf(viewerId);
    const query = { viewer, group, filter };
    const [rows, total] = await Promise.all([
      this.items.page(query, after, SPACE_PAGE_SIZE + 1),
      this.items.count(query),
    ]);
    const shown = rows.slice(0, SPACE_PAGE_SIZE);
    const last = shown.at(-1);
    return {
      items: shown.map(toSpaceItem),
      total,
      nextCursor:
        last === undefined || rows.length === shown.length
          ? null
          : encodeCursor({
              at: last.updatedMs,
              kind: last.kind,
              id: last.id,
            } satisfies SpacePosition),
    };
  }

  async audience(
    actor: Actor,
    kind: SharedItemKind,
    id: string,
  ): Promise<ItemAudience> {
    const { subject } = await this.owned(actor.id, kind, id);
    return this.named(await this.audiences.of(subject));
  }

  /** Replaces the holders of the item with their levels; the change and its audit event are one transaction. */
  async setAudience(
    actor: Actor,
    kind: SharedItemKind,
    id: string,
    body: ItemAudienceBody,
  ): Promise<ItemAudience> {
    const item = await this.owned(actor.id, kind, id);
    if (kind === 'file') assertViewOnly(body);
    const after = await this.db.transaction(async () => {
      const circle = await this.audiences.replace({
        isAdmin: actor.isAdmin,
        subject: item.subject,
        body,
      });
      await this.audit('space_audience', actor.id, item, circle);
      return circle.after;
    });
    return this.named(after);
  }

  /**
   * Deletes the document or the file for everyone with all that belongs to it; the messages of its conversation stay,
   * and a live conversation learns that its documents or files changed.
   */
  async delete(actor: Actor, kind: SharedItemKind, id: string): Promise<void> {
    const item = await this.owned(actor.id, kind, id);
    await this.db.transaction(async () => {
      const before = await this.audiences.of(item.subject);
      if ('documentId' in item.subject)
        await this.documents.delete(item.subject.documentId);
      else if ('fileId' in item.subject)
        await this.files.delete(item.subject.fileId);
      if (item.liveThreadId !== null)
        await signalConversation(this.signals, {
          ownerId: item.ownerId,
          event: {
            type: 'change',
            data: { threadId: item.liveThreadId, kind: 'documents' },
          },
        });
      await this.audit('space_delete', actor.id, item, {
        before,
        after: null,
      });
    });
  }

  /**
   * The item the actor owns and Space lists: a holder gets 403 ITEM_FORBIDDEN, and his own item Space does not hold —
   * an upload, a training's document — answers as a missing one.
   */
  private async owned(
    actorId: string,
    kind: SharedItemKind,
    id: string,
  ): Promise<OwnedItem> {
    const item =
      kind === 'document'
        ? await this.ownedDocument(actorId, id)
        : await this.ownedFile(actorId, id);
    const viewer = await this.identity.viewerOf(actorId);
    if (!(await this.items.isMine(viewer, item))) throw itemNotFound(kind);
    return item;
  }

  private async ownedDocument(actorId: string, documentId: string) {
    const { item } = await this.access.document(actorId, documentId, 'owner');
    return {
      kind: 'document' as const,
      id: String(item.id),
      subject: { documentId: item.id },
      title: item.title,
      ownerId: item.ownerId,
      liveThreadId: liveThreadId(item),
    };
  }

  private async ownedFile(actorId: string, fileId: string) {
    const { item } = await this.access.file(actorId, fileId, 'owner');
    return {
      kind: 'file' as const,
      id: item.id,
      subject: { fileId: item.id },
      title: item.name,
      ownerId: item.ownerId,
      liveThreadId: liveThreadId(item),
    };
  }

  /** The circle with the names of its holders, by name. */
  private async named({
    everyone,
    roles,
    users,
  }: ItemAudienceBody): Promise<ItemAudience> {
    const [roleNames, userNames] = await Promise.all([
      this.identity.roleNames(roles.map(({ id }) => id)),
      this.identity.userNames(users.map(({ id }) => id)),
    ]);
    return {
      everyone,
      roles: withLevels(roleNames, roles),
      users: withLevels(userNames, users),
    };
  }

  private audit(
    kind: 'space_audience' | 'space_delete',
    actorId: string,
    item: OwnedItem,
    circle: {
      readonly before: ItemAudienceBody;
      readonly after: ItemAudienceBody | null;
    },
  ): Promise<void> {
    const sample = (holders: ItemAudienceBody) => ({
      kind: item.kind,
      title: item.title,
      ownerId: item.ownerId,
      ...holders,
    });
    return this.auditLog.record({
      kind,
      actor: actorId,
      objectType: 'space_item',
      objectId: item.id,
      before: sample(circle.before),
      after: circle.after && sample(circle.after),
      outcome: 'ok',
    });
  }
}

/** A file and a picture are only viewed: 400 VALIDATION_FAILED for any other level. */
function assertViewOnly({ everyone, roles, users }: ItemAudienceBody): void {
  const { view } = ItemLevelSchema.enum;
  if (
    [everyone ?? view, ...[...roles, ...users].map(({ level }) => level)].some(
      (level) => level !== view,
    )
  )
    throw apiError(400, 'VALIDATION_FAILED', [
      `level: a file is shared only at the level ${view}`,
    ]);
}

function withLevels(
  names: readonly { readonly id: string; readonly name: string }[],
  holders: ItemAudienceBody['roles'],
): ItemAudience['roles'] {
  return names.flatMap(({ id, name }) =>
    holders
      .filter((holder) => holder.id === id)
      .map(({ level }) => ({ id, name, level })),
  );
}
