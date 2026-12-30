import { z } from 'zod';

import { ToolOutcomeSchema, ToolRefusalReasonSchema } from '../agents/agents';
import { CursorSchema } from './identity';

/** Page size of GET /api/admin/actions. */
export const ADMIN_ACTION_PAGE_SIZE = 50;

/** Whose consent sent the call: a card, the permission of the conversation or the full access of a schedule. */
export const ActionGroundSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card') }),
  z.object({ kind: z.literal('conversation') }),
  z.object({ kind: z.literal('schedule'), scheduleId: z.uuid() }),
]);
export type ActionGround = z.infer<typeof ActionGroundSchema>;

const ActionCallSchema = z.object({
  tool: z.string(),
  /** MCP server id; `null` for a script's run. */
  server: z.string().nullable(),
  /** What the call was about: path and short value. */
  target: z.array(z.object({ name: z.string(), value: z.string() })),
  /** The other arguments, a list's items added up; `chars: null` for a secret field. */
  otherArgs: z.array(
    z.object({ name: z.string(), chars: z.number().nullable() }),
  ),
  /** `null` while the call runs. */
  outcome: ToolOutcomeSchema.nullable(),
  refusalReason: ToolRefusalReasonSchema.nullable(),
});
export type ActionCall = z.infer<typeof ActionCallSchema>;

/** One external action of a user's agent: a direct change or the run of a changing script. */
export const AdminActionSchema = ActionCallSchema.extend({
  id: z.string(),
  at: z.iso.datetime(),
  user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
  conversation: z.object({
    id: z.uuid(),
    kind: z.enum(['chat', 'assistant']),
  }),
  /** The name of the agent's record, never the text of its task. */
  agent: z.string(),
  ground: ActionGroundSchema,
  /** The external calls of a script's run, in call order; empty for a direct call. */
  calls: z.array(ActionCallSchema),
});
export type AdminAction = z.infer<typeof AdminActionSchema>;

/** Query of GET /api/admin/actions. `cursor` is opaque: pass `nextCursor` of the previous page as is. */
export const AdminActionListQuerySchema = z.object({
  cursor: CursorSchema.optional(),
});
export type AdminActionListQuery = z.infer<typeof AdminActionListQuerySchema>;

export const AdminActionPageSchema = z.object({
  actions: z.array(AdminActionSchema).max(ADMIN_ACTION_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type AdminActionPage = z.infer<typeof AdminActionPageSchema>;
