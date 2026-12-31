import { z } from 'zod';

import { LanguageSchema } from '../access/identity';

import { ItemPersonSchema } from './items';

/** The longest comment or reply, in characters. */
export const COMMENT_TEXT_MAX_LENGTH = 5_000;
/** The longest quoted phrase, in characters. */
export const COMMENT_QUOTE_MAX_LENGTH = 10_000;
/** The visible text kept before and after the quote, in characters. */
export const COMMENT_CONTEXT_LENGTH = 40;

const CommentTextSchema = z.string().trim().min(1).max(COMMENT_TEXT_MAX_LENGTH);

/**
 * Where a comment stands in the visible text of the document: the quote, the text around it (empty — the edge of the
 * document) and the start of the quote.
 */
const commentPlaceFields = {
  quote: z.string().min(1).max(COMMENT_QUOTE_MAX_LENGTH),
  before: z.string().max(COMMENT_CONTEXT_LENGTH),
  after: z.string().max(COMMENT_CONTEXT_LENGTH),
  position: z.int32().nonnegative(),
};

/** Body of POST /api/documents/:documentId/comments. */
export const AddCommentBodySchema = z.strictObject({
  text: CommentTextSchema,
  ...commentPlaceFields,
  /** `updatedAt` of the document the commenter saw; another time now is 409 DOCUMENT_VERSION_CONFLICT. */
  documentUpdatedAt: z.iso.datetime(),
});
export type AddCommentBody = z.infer<typeof AddCommentBodySchema>;

/** Body of POST /api/documents/:documentId/comments/:commentId/replies. */
export const ReplyCommentBodySchema = z.strictObject({
  text: CommentTextSchema,
});
export type ReplyCommentBody = z.infer<typeof ReplyCommentBodySchema>;

/** Body of PUT /api/documents/:documentId/comments/:commentId/resolved: resolve it or open it again. */
export const ResolveCommentBodySchema = z.strictObject({
  resolved: z.boolean(),
});
export type ResolveCommentBody = z.infer<typeof ResolveCommentBodySchema>;

/** Body of POST /api/documents/:documentId/comments/:commentId/hand: the language of the message to the agent. */
export const HandCommentBodySchema = z.strictObject({
  language: LanguageSchema,
});
export type HandCommentBody = z.infer<typeof HandCommentBodySchema>;

export const CommentReplySchema = z.object({
  id: z.uuid(),
  author: ItemPersonSchema,
  text: z.string(),
  createdAt: z.iso.datetime(),
  /** The viewer may delete it. */
  canDelete: z.boolean(),
});
export type CommentReply = z.infer<typeof CommentReplySchema>;

/** A comment on a document with its replies, oldest first. */
export const DocumentCommentSchema = z.object({
  id: z.uuid(),
  /** `null` together with `text` — the comment is deleted, its replies stay. */
  author: ItemPersonSchema.nullable(),
  text: z.string().nullable(),
  createdAt: z.iso.datetime(),
  ...commentPlaceFields,
  /** `null` — open. */
  resolvedAt: z.iso.datetime().nullable(),
  /** The viewer may delete it. */
  canDelete: z.boolean(),
  replies: z.array(CommentReplySchema),
  /** When the owner handed it to the agent, `null` — not handed; only the document's owner gets the field. */
  handedAt: z.iso.datetime().nullable().optional(),
});
export type DocumentComment = z.infer<typeof DocumentCommentSchema>;

/** Response of GET /api/documents/:documentId/comments: every comment, oldest first. */
export const DocumentCommentsViewSchema = z.object({
  comments: z.array(DocumentCommentSchema),
});
export type DocumentCommentsView = z.infer<typeof DocumentCommentsViewSchema>;
