import { z } from 'zod';

import { FileSummarySchema } from './files';
import { DocumentIdSchema, DocumentVersionNumberSchema } from './threads';

const ThreadScreenSchema = z.object({ kind: z.literal('thread') });

const DocumentScreenSchema = z.object({
  kind: z.literal('document'),
  documentId: DocumentIdSchema,
  version: DocumentVersionNumberSchema,
});

const ActivityScreenSchema = z.object({
  kind: z.literal('activity'),
  activityId: z.uuid(),
});

/**
 * What the user had open when he composed a message: only the conversation, a document in one of its versions, a file,
 * or an activity of his assistant. A request without it means the conversation alone.
 */
export const ScreenSchema = z.discriminatedUnion('kind', [
  ThreadScreenSchema,
  DocumentScreenSchema,
  z.object({ kind: z.literal('file'), fileId: z.uuid() }),
  ActivityScreenSchema,
]);
export type Screen = z.infer<typeof ScreenSchema>;

/**
 * The context of a message as its history entry keeps it: the conversation, its project (`null` — outside projects)
 * and the open screen as the server checked it. A document carries the snapshot of its version — `text` in the entry,
 * or `fileId` of the conversation file that holds a long one; a file carries its summary without the content, an
 * activity its title at the send.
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
    ActivityScreenSchema.extend({ title: z.string() }),
  ]),
});
export type MessageContext = z.infer<typeof MessageContextSchema>;
