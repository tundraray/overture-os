import {
  DocumentCommentSchema,
  DocumentCommentsViewSchema,
  type AddCommentBody,
  type DocumentComment,
  type DocumentCommentsView,
  type HandCommentBody,
  type ReplyCommentBody,
  type ResolveCommentBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

const commentsRoute = (documentId: number): string =>
  `/api/documents/${documentId}/comments`;

const commentRoute = (documentId: number, commentId: string): string =>
  `${commentsRoute(documentId)}/${encodeURIComponent(commentId)}`;

export const commentsApi = {
  list: (documentId: number): Promise<DocumentCommentsView> =>
    apiRequest({
      path: commentsRoute(documentId),
      schema: DocumentCommentsViewSchema,
    }),
  /** 409 DOCUMENT_VERSION_CONFLICT when the saved text is no longer the one the phrase was selected in. */
  add: (documentId: number, body: AddCommentBody): Promise<DocumentComment> =>
    apiRequest({
      path: commentsRoute(documentId),
      method: 'POST',
      body,
      schema: DocumentCommentSchema,
    }),
  /** 409 COMMENT_CLOSED when the comment is resolved. */
  reply: (
    documentId: number,
    commentId: string,
    body: ReplyCommentBody,
  ): Promise<DocumentComment> =>
    apiRequest({
      path: `${commentRoute(documentId, commentId)}/replies`,
      method: 'POST',
      body,
      schema: DocumentCommentSchema,
    }),
  resolve: (
    documentId: number,
    commentId: string,
    body: ResolveCommentBody,
  ): Promise<DocumentComment> =>
    apiRequest({
      path: `${commentRoute(documentId, commentId)}/resolved`,
      method: 'PUT',
      body,
      schema: DocumentCommentSchema,
    }),
  /** Deletes a comment or a reply. */
  remove: (documentId: number, commentId: string): Promise<void> =>
    apiRequest({ path: commentRoute(documentId, commentId), method: 'DELETE' }),
  /** Sends the comment to the document's conversation as the owner's message. */
  hand: (
    documentId: number,
    commentId: string,
    body: HandCommentBody,
  ): Promise<DocumentComment> =>
    apiRequest({
      path: `${commentRoute(documentId, commentId)}/hand`,
      method: 'POST',
      body,
      schema: DocumentCommentSchema,
    }),
};
