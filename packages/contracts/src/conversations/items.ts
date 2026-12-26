import { z } from 'zod';

/** What a holder may do with a shared item, lowest first; a level above `view` exists only on a document. */
export const ItemLevelSchema = z.enum(['view', 'comment', 'edit']);
export type ItemLevel = z.infer<typeof ItemLevelSchema>;

/** What the viewer may do with a document or a file he can open: its owner, or a holder with his highest level. */
export type ItemAccessLevel = 'owner' | ItemLevel;

/** A person next to an item or a comment: his name, or else his email. */
export const ItemPersonSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
export type ItemPerson = z.infer<typeof ItemPersonSchema>;

/**
 * The conversation an item appeared in, for its owner only: the root the web opens; `null` — the conversation is
 * deleted.
 */
export const ItemThreadIdSchema = z.uuid().nullable();
