import { z } from 'zod';

/**
 * Why the chat did not accept a message sent without the user at the screen, a delayed one or a task's: a chosen
 * record is not available to the user, the conversation is missing or does not accept messages, a new conversation
 * could not start because of its model or the model's provider, or any other refusal of the send. `interrupted` — the
 * message waited in the queue of a conversation with a CLI when the user stopped it.
 */
export const SendRefusalSchema = z.enum([
  'agent_unavailable',
  'conversation_closed',
  'model_unavailable',
  'not_accepted',
  'interrupted',
]);
export type SendRefusal = z.infer<typeof SendRefusalSchema>;

/**
 * A fact the user is told about that has a page but no conversation. `path` is the address of that page from the
 * site's root, with its query and anchor when it has them: a click opens it, and a newer notification with the same
 * `path` replaces the previous one. The other fields are the data its texts are built from.
 */
export const NoticeSchema = z.discriminatedUnion('kind', [
  /** The message of a task or of an activity was not accepted at its time. */
  z.object({
    kind: z.literal('task_refused'),
    path: z.string(),
    /** The title of the task or the activity. */
    name: z.string(),
    refusal: SendRefusalSchema,
  }),
  /** The user's connection to an MCP server has ended or ends within 24 hours. */
  z.object({
    kind: z.literal('mcp_connection'),
    path: z.string(),
    server: z.string(),
    event: z.enum(['ending', 'ended']),
    /** Tasks that may use the server, at most three, the nearest run first; the sender has cut long titles. */
    tasks: z.array(z.string()),
    /** How many more tasks may use the server. */
    moreTasks: z.number().int().nonnegative(),
  }),
]);
export type Notice = z.infer<typeof NoticeSchema>;
