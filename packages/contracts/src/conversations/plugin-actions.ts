import { z } from 'zod';

import { ScriptNameSchema, ToolRefusalReasonSchema } from '../agents/agents';
import { PluginKeySchema } from '../agents/library';
import { PluginActionSchema } from './apps';
import { AnswerToolCallSchema, ToolResultEntrySchema } from './chat';

/** The actions of the shipped plugins and the calls the user makes by pressing a button of a plugin's tab. */

export const PLUGIN_ACTION_TOOL_PREFIX = 'plugin__';

/** The tool name of a plugin's action: no MCP tool and no tool of the platform has such a name. */
export function pluginActionToolName(key: string, action: string): string {
  return `${PLUGIN_ACTION_TOOL_PREFIX}${key}__${action}`;
}

/** Whether an action runs now; `detail` — the missing program of `program_missing`. */
export const ActionAvailabilitySchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(true) }),
  z.object({
    available: z.literal(false),
    reason: ToolRefusalReasonSchema,
    detail: z.string().min(1).optional(),
  }),
]);
export type ActionAvailability = z.infer<typeof ActionAvailabilitySchema>;

const actionViewFields = PluginActionSchema.options[0].omit({
  executor: true,
  grantBy: true,
}).shape;

/** One shipped plugin with its actions, a row of `GET /api/plugin-actions`. */
export const PluginActionsSchema = z.object({
  pluginId: z.string(),
  key: PluginKeySchema,
  name: z.string(),
  /** The viewer turned the plugin on. */
  enabled: z.boolean(),
  appId: z.string(),
  /** The plugin's app has a screen, so the plugin has a tab. */
  tab: z.boolean(),
  actions: z.array(
    z.object({ ...actionViewFields, availability: ActionAvailabilitySchema }),
  ),
});
export type PluginActions = z.infer<typeof PluginActionsSchema>;

/** The body of `POST /api/threads/:threadId/actions`; the client picks `callId`, so a repeated request is one press. */
export const ActionCallBodySchema = z.strictObject({
  callId: z.uuid(),
  plugin: PluginKeySchema,
  action: ScriptNameSchema,
  args: z.record(z.string(), z.unknown()),
});
export type ActionCallBody = z.infer<typeof ActionCallBodySchema>;

/**
 * What became of a press: `call` is `null` while it waits in the conversation's queue, `result` is `null` while the call
 * is open. A press stopped in the queue ends `interrupted`. `value` — the whole value of a successful call only.
 */
export const ActionCallViewSchema = z.union([
  z.object({ call: z.null(), result: z.null() }),
  z.object({ call: AnswerToolCallSchema, result: z.null() }),
  z.object({
    call: AnswerToolCallSchema,
    result: ToolResultEntrySchema,
    value: z.unknown().optional(),
  }),
]);
export type ActionCallView = z.infer<typeof ActionCallViewSchema>;
