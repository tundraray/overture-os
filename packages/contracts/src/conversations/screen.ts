import { z } from 'zod';

import { FileSummarySchema } from './files';
import { DocumentIdSchema, DocumentVersionNumberSchema } from './threads';

const ThreadScreenSchema = z.object({ kind: z.literal('thread') });

const DocumentScreenSchema = z.object({
  kind: z.literal('document'),
  documentId: DocumentIdSchema,
  version: DocumentVersionNumberSchema,
});

/**
 * What the user had open when he composed a message: only the conversation, a document in one of its versions, or a
 * file. A request without it means the conversation alone.
 */
export const ScreenSchema = z.discriminatedUnion('kind', [
  ThreadScreenSchema,
  DocumentScreenSchema,
  z.object({ kind: z.literal('file'), fileId: z.uuid() }),
]);
export type Screen = z.infer<typeof ScreenSchema>;

/**
 * The context of a message as its history entry keeps it: the conversation, its project (`null` — outside projects)
 * and the open screen as the server checked it. A document carries the snapshot of its version — `text` in the entry,
 * or `fileId` of the conversation file that holds a long one; a file carries its summary without the content.
 */
export const MessageContextSchema = z.object({
  projectId: z.uuid().nullable(),
  threadId: z.uuid(),
  screen: z.discriminatedUnion('kind', [
    ThreadScreenSchema,
    DocumentScreenSchema.extend({
      title: z.string(),
      text: z.string().nullable(),
      fileId: z.uuid().nullable(),
    }),
    z.object({ kind: z.literal('file'), file: FileSummarySchema }),
  ]),
});
export type MessageContext = z.infer<typeof MessageContextSchema>;
