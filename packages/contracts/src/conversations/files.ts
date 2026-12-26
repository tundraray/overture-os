import { z } from 'zod';

import { ItemPersonSchema, ItemThreadIdSchema } from './items';
import { ApiErrorSchema } from './threads';

/**
 * The kind of a conversation file (conversation-files design-server.md, KD-4), decided once when it is written:
 * `image` (PNG, JPEG, GIF, WebP) and `pdf` by the signature of the bytes, `text` when the bytes read as UTF-8
 * without a zero byte, `other` for the rest.
 */
export const FileKindSchema = z.enum(['image', 'pdf', 'text', 'other']);
export type FileKind = z.infer<typeof FileKindSchema>;

/**
 * A file as history entries and routes carry it, without its bytes: the response of POST /api/files, the
 * `files` of `task` and `user_message`, the `file` of a `save_file` result.
 */
export const FileSummarySchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  mediaType: z.string().min(1),
  kind: FileKindSchema,
  /** Bytes. */
  size: z.number().int().nonnegative(),
});
export type FileSummary = z.infer<typeof FileSummarySchema>;

/**
 * A line of GET /api/threads/:threadId/files. `addedBy` is `null` for a file the user attached, otherwise the
 * conversation of the agent that saved it, its run name and `chat: true` for the main agent of a chat.
 */
export const ThreadFileSchema = FileSummarySchema.extend({
  createdAt: z.iso.datetime(),
  addedBy: z
    .object({
      agentId: z.string().min(1),
      name: z.string(),
      chat: z.boolean(),
    })
    .nullable(),
});
export type ThreadFile = z.infer<typeof ThreadFileSchema>;

/** Response of GET /api/threads/:threadId/files: newest first, each file once. */
export const ThreadFilesResponseSchema = z.object({
  files: z.array(ThreadFileSchema),
});
export type ThreadFilesResponse = z.infer<typeof ThreadFilesResponseSchema>;

const fileItemFields = {
  ...FileSummarySchema.shape,
  createdAt: z.iso.datetime(),
  owner: ItemPersonSchema,
};

/** Response of GET /api/files/:fileId: a file or a picture on its page; its bytes are at …/content. */
export const FileItemSchema = z.discriminatedUnion('access', [
  z.object({
    ...fileItemFields,
    access: z.literal('owner'),
    threadId: ItemThreadIdSchema,
  }),
  z.object({ ...fileItemFields, access: z.literal('view') }),
]);
export type FileItem = z.infer<typeof FileItemSchema>;

/** 413 FILE_TOO_LARGE of POST /api/files: the file is larger than the limit `limitMb`, in megabytes. */
export const FileTooLargeErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('FILE_TOO_LARGE'),
  limitMb: z.number().int().positive(),
});
export type FileTooLargeError = z.infer<typeof FileTooLargeErrorSchema>;

/** The agent's tool that reads a page of a text file of its own (conversation-files KD-5). */
export const READ_FILE_TOOL = 'read_file';
/** The agent's tool that saves a text file; its `tool_result` carries the file in `file` (KD-5, DC-10). */
export const SAVE_FILE_TOOL = 'save_file';
