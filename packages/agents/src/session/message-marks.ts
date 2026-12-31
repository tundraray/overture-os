import { z } from 'zod';

/** The marks of a queued user's message that say whose words it holds. */
export const MessageMarksSchema = z.object({
  /** The tracker task that sent the message at its time. */
  trackerTaskId: z.string().optional(),
  /** The user's words, passed on by their personal assistant. */
  fromAssistant: z.literal(true).optional(),
});
