import type { CommentReply, DocumentComment } from '@overture-os/contracts';
import type { DocumentCommentRow } from '@overture-os/db';

import { personName } from '../../common/person-name';

/** Who looks at the comments. */
export interface CommentViewer {
  readonly id: string;
  readonly isDocumentOwner: boolean;
}

/** A comment itself, not a reply: its place in the document is set. */
export type CommentRow = DocumentCommentRow & {
  readonly quote: string;
  readonly before: string;
  readonly after: string;
  readonly position: number;
};

export function isComment(row: DocumentCommentRow): row is CommentRow {
  return row.parentId === null;
}

/** The author deletes his own comment or reply, the document's owner any; a deleted comment is not deleted again. */
export const mayDelete = (
  row: DocumentCommentRow,
  viewer: CommentViewer,
): boolean =>
  row.text !== null && (viewer.isDocumentOwner || row.authorId === viewer.id);

const authorOf = (row: DocumentCommentRow) => ({
  id: row.authorId,
  name: personName(row.authorName, row.authorEmail),
});

function toReply(row: DocumentCommentRow, viewer: CommentViewer): CommentReply {
  return {
    id: row.id,
    author: authorOf(row),
    // A reply always has its text: only a comment is kept without one.
    text: row.text ?? '',
    createdAt: row.createdAt.toISOString(),
    canDelete: mayDelete(row, viewer),
  };
}

/** The comments of a document with their replies, both in the order of the rows; `handedAt` is only for its owner. */
export function toDocumentComments(
  rows: readonly DocumentCommentRow[],
  viewer: CommentViewer,
): DocumentComment[] {
  return rows.filter(isComment).map((row) => ({
    id: row.id,
    author: row.text === null ? null : authorOf(row),
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    quote: row.quote,
    before: row.before,
    after: row.after,
    position: row.position,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    canDelete: mayDelete(row, viewer),
    replies: rows
      .filter((reply) => reply.parentId === row.id)
      .map((reply) => toReply(reply, viewer)),
    ...(viewer.isDocumentOwner
      ? { handedAt: row.handedAt?.toISOString() ?? null }
      : {}),
  }));
}
