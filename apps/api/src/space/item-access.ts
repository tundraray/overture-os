import { Inject, Injectable, type HttpException } from '@nestjs/common';

import { LOGGER, type Logger } from '@overture-os/common';
import type { ItemAccessLevel, SharedItemKind } from '@overture-os/contracts';
import {
  DocumentsRepository,
  FilesRepository,
  SharesRepository,
  type SharedSubject,
} from '@overture-os/db';

import { httpError } from '../common/api-error';
import { documentNumber } from '../common/document-number';
import { isUuid } from '../common/is-uuid';
import { IdentityDirectory } from '../identity/identity-directory';

import { allows, decideAccess } from './access-rules';

export type DocumentItem = NonNullable<
  Awaited<ReturnType<DocumentsRepository['find']>>
>;
export type FileItemRow = NonNullable<
  Awaited<ReturnType<FilesRepository['findItem']>>
>;

/** A document or a file the viewer may open, with what he may do with it. */
export interface Opened<Item> {
  readonly access: ItemAccessLevel;
  readonly item: Item;
}

/** The one answer about an item that is missing or closed to the viewer. */
export const itemNotFound = (kind: SharedItemKind): HttpException =>
  httpError(kind === 'document' ? 'DOCUMENT_NOT_FOUND' : 'FILE_NOT_FOUND');

/**
 * The conversation of the item its owner may go to; `null` — it is deleted, he does not see its project, or the file is
 * his own upload.
 */
export const liveThreadId = (item: {
  readonly rootId: string | null;
  readonly deletedAt: Date | null;
  readonly rootSeen: boolean;
}): string | null =>
  item.deletedAt === null && item.rootSeen ? item.rootId : null;

/**
 * The one way to a document or a file by its id: every route that returns or changes one gets it here with the access
 * it needs. A missing item, a malformed id and an item not open to the viewer answer alike, 404; an access lower than
 * `needed` is 403 ITEM_FORBIDDEN. Holders and roles are read at every call, so a taken right ends with the next
 * request.
 */
@Injectable()
export class ItemAccess {
  private readonly logger: Logger;

  constructor(
    private readonly documents: DocumentsRepository,
    private readonly files: FilesRepository,
    private readonly shares: SharesRepository,
    private readonly identity: IdentityDirectory,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'space.access' });
  }

  async document(
    viewerId: string,
    documentId: string,
    needed: ItemAccessLevel,
  ): Promise<Opened<DocumentItem>> {
    const id = documentNumber(documentId);
    const item = id === undefined ? undefined : await this.documents.find(id);
    return this.opened(viewerId, needed, {
      kind: 'document',
      id: documentId,
      item,
      subjectOf: (found) => ({ documentId: found.id }),
    });
  }

  async file(
    viewerId: string,
    fileId: string,
    needed: ItemAccessLevel,
  ): Promise<Opened<FileItemRow>> {
    const item = isUuid(fileId) ? await this.files.findItem(fileId) : undefined;
    return this.opened(viewerId, needed, {
      kind: 'file',
      id: fileId,
      item,
      subjectOf: (found) => ({ fileId: found.id }),
    });
  }

  private async opened<Item extends { readonly ownerId: string }>(
    viewerId: string,
    needed: ItemAccessLevel,
    asked: {
      readonly kind: SharedItemKind;
      readonly id: string;
      readonly item: Item | undefined;
      readonly subjectOf: (item: Item) => SharedSubject;
    },
  ): Promise<Opened<Item>> {
    const { kind, id, item } = asked;

    const access =
      item === undefined
        ? null
        : await this.accessTo(viewerId, item, asked.subjectOf(item));

    this.logger.info('item access', { viewerId, kind, id, needed, access });
    if (item === undefined || access === null) throw itemNotFound(kind);
    if (!allows(access, needed)) throw httpError('ITEM_FORBIDDEN');

    return { access, item };
  }

  /** What the viewer may do with a found item; `null` — it is closed to him. */
  async accessTo(
    viewerId: string,
    item: { readonly ownerId: string },
    subject: SharedSubject,
  ): Promise<ItemAccessLevel | null> {
    if (item.ownerId === viewerId) {
      return decideAccess({ isOwner: true, levels: [] });
    }

    const viewer = await this.identity.viewerOf(viewerId);
    return decideAccess({
      isOwner: false,
      levels: await this.shares.levelsOf(subject, viewer),
    });
  }
}
