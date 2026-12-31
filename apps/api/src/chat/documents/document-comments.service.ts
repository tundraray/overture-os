import { Injectable } from '@nestjs/common';

import type {
  AddCommentBody,
  DocumentComment,
  DocumentCommentsView,
  ItemAccessLevel,
  Language,
} from '@overture-os/contracts';
import {
  Db,
  DocumentCommentsRepository,
  type DocumentCommentRow,
} from '@overture-os/db';

import { httpError } from '../../common/api-error';
import { personName } from '../../common/person-name';
import {
  ItemAccess,
  liveThreadId,
  type DocumentItem,
} from '../../space/item-access';
import { ConversationsService } from '../threads/conversations.service';

import { commentMessage } from './comment-message';
import {
  isComment,
  mayDelete,
  toDocumentComments,
  type CommentRow,
  type CommentViewer,
} from './comment-view';
import { DocumentsService } from './documents.service';

/** A document a person comments on, with who he is to it. */
interface Commented {
  readonly item: DocumentItem;
  readonly viewer: CommentViewer;
}

/**
 * People's comments on a document: a comment on a phrase of the saved text, the replies to it, its resolving, and its
 * hand-over to the agent as an ordinary message of the document's owner. Nothing here writes the document.
 */
@Injectable()
export class DocumentCommentsService {
  constructor(
    private readonly db: Db,
    private readonly access: ItemAccess,
    private readonly documents: DocumentsService,
    private readonly rows: DocumentCommentsRepository,
    private readonly conversations: ConversationsService,
  ) {}

  async list(
    viewerId: string,
    documentId: string,
  ): Promise<DocumentCommentsView> {
    return this.view(await this.opened(viewerId, documentId, 'comment'));
  }

  /** A comment on a phrase of the text the person saw; 409 DOCUMENT_VERSION_CONFLICT — the saved text is another now. */
  async add(
    viewerId: string,
    documentId: string,
    { documentUpdatedAt, ...comment }: AddCommentBody,
  ): Promise<DocumentComment> {
    const commented = await this.writable(viewerId, documentId);
    const { item } = commented;
    if (item.updatedAt.getTime() !== Date.parse(documentUpdatedAt)) {
      throw httpError('DOCUMENT_VERSION_CONFLICT');
    }

    const id = await this.rows.insert({
      ...comment,
      documentId: item.id,
      authorId: viewerId,
    });

    return this.shown(commented, id);
  }

  /** A reply to a comment; 409 COMMENT_CLOSED — it is resolved. */
  async reply(
    viewerId: string,
    documentId: string,
    commentId: string,
    text: string,
  ): Promise<DocumentComment> {
    const commented = await this.writable(viewerId, documentId);
    const comment = await this.comment(commented.item, commentId);
    if (comment.resolvedAt !== null) throw httpError('COMMENT_CLOSED');

    await this.rows.insert({
      documentId: commented.item.id,
      parentId: comment.id,
      authorId: viewerId,
      text,
    });

    return this.shown(commented, comment.id);
  }

  /** Resolves the comment or opens it again. */
  async resolve(
    viewerId: string,
    documentId: string,
    commentId: string,
    resolved: boolean,
  ): Promise<DocumentComment> {
    const commented = await this.writable(viewerId, documentId);
    const comment = await this.comment(commented.item, commentId);

    await this.rows.update(comment.id, {
      resolvedAt: resolved ? new Date() : null,
    });

    return this.shown(commented, comment.id);
  }

  /**
   * Deletes a comment or a reply. A comment with replies loses only its text; the last reply of such a comment takes
   * the comment with it.
   */
  async delete(
    viewerId: string,
    documentId: string,
    id: string,
  ): Promise<void> {
    const { item, viewer } = await this.writable(viewerId, documentId);
    const rows = await this.rows.list(item.id);
    const row = found(rows, id);
    if (row.text === null) throw httpError('COMMENT_CLOSED');
    if (!mayDelete(row, viewer)) throw httpError('ITEM_FORBIDDEN');

    const replies = (commentId: string) =>
      rows.filter((other) => other.parentId === commentId);

    if (replies(row.id).length > 0) {
      await this.rows.update(row.id, { text: null });
      return;
    }

    const parent = rows.find((other) => other.id === row.parentId);

    const lastOfDeleted =
      parent?.text === null && replies(parent.id).length === 1;

    await this.rows.delete(lastOfDeleted ? parent.id : row.id);
  }

  /**
   * Sends the comment to the document's conversation as the owner's message, once; the mark and the message are one
   * transaction. 404 THREAD_NOT_FOUND — the owner has no conversation to go to (`liveThreadId`), 409 COMMENT_CLOSED — the comment is resolved,
   * deleted or already handed.
   */
  async hand(
    viewerId: string,
    documentId: string,
    commentId: string,
    language: Language,
    installationId: string | null,
  ): Promise<DocumentComment> {
    const commented = await this.writable(viewerId, documentId, 'owner');
    const { item } = commented;
    const threadId = liveThreadId(item);
    if (threadId === null) throw httpError('THREAD_NOT_FOUND');

    const comment = await this.comment(item, commentId);
    const { text } = comment;
    if (text === null) throw httpError('COMMENT_CLOSED');

    return this.db.transaction(async () => {
      if (!(await this.rows.markHanded(comment.id))) {
        throw httpError('COMMENT_CLOSED');
      }

      await this.conversations.sendWithoutKey(threadId, item.ownerId, {
        text: commentMessage(language, {
          title: item.title,
          quote: comment.quote,
          author:
            comment.authorId === viewerId
              ? null
              : personName(comment.authorName, comment.authorEmail),
          text,
        }),
        installationId,
      });

      return this.shown(commented, comment.id);
    });
  }

  private async opened(
    viewerId: string,
    documentId: string,
    needed: ItemAccessLevel,
  ): Promise<Commented> {
    const { access, item } = await this.access.document(
      viewerId,
      documentId,
      needed,
    );

    return {
      item,
      viewer: { id: viewerId, isDocumentOwner: access === 'owner' },
    };
  }

  /** The document of a writing operation; 409 DOCUMENT_READ_ONLY — its conversation takes no changes. */
  private async writable(
    viewerId: string,
    documentId: string,
    needed: ItemAccessLevel = 'comment',
  ): Promise<Commented> {
    const commented = await this.opened(viewerId, documentId, needed);
    if (await this.documents.readOnly(commented.item.rootId)) {
      throw httpError('DOCUMENT_READ_ONLY');
    }

    return commented;
  }

  /** A comment of the document, not a reply; anything else is 404 COMMENT_NOT_FOUND. */
  private async comment(
    item: DocumentItem,
    commentId: string,
  ): Promise<CommentRow> {
    const row = found(await this.rows.list(item.id), commentId);
    if (!isComment(row)) throw httpError('COMMENT_NOT_FOUND');

    return row;
  }

  private async view({
    item,
    viewer,
  }: Commented): Promise<DocumentCommentsView> {
    return {
      comments: toDocumentComments(await this.rows.list(item.id), viewer),
    };
  }

  /** The comment as it stands after a write. */
  private async shown(
    commented: Commented,
    commentId: string,
  ): Promise<DocumentComment> {
    const { comments } = await this.view(commented);
    const comment = comments.find(({ id }) => id === commentId);
    if (comment === undefined) throw httpError('COMMENT_NOT_FOUND');

    return comment;
  }
}

/** The row with this id among the document's comments and replies, else 404 COMMENT_NOT_FOUND. */
function found(
  rows: readonly DocumentCommentRow[],
  id: string,
): DocumentCommentRow {
  const row = rows.find((candidate) => candidate.id === id);
  if (row === undefined) throw httpError('COMMENT_NOT_FOUND');

  return row;
}
