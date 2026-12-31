import { z } from 'zod';

import { ScriptNameSchema } from '../agents/agents';
import { PluginKeySchema } from '../agents/library';

import { PluginActionSchema } from './apps';

/** The actions of the shipped plugins and the presses of the buttons of a plugin's tab. */

export const PLUGIN_ACTION_TOOL_PREFIX = 'plugin__';

/** The tool name of a plugin's action: no MCP tool and no tool of the platform has such a name. */
export function pluginActionToolName(key: string, action: string): string {
  return `${PLUGIN_ACTION_TOOL_PREFIX}${key}__${action}`;
}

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
  actions: z.array(PluginActionSchema.options[0].omit({ executor: true })),
});
export type PluginActions = z.infer<typeof PluginActionsSchema>;

/** The body of `POST /api/threads/:threadId/actions`: a press of a button runs the action once and answers its value. */
export const ActionCallBodySchema = z.strictObject({
  plugin: PluginKeySchema,
  action: ScriptNameSchema,
  args: z.record(z.string(), z.unknown()),
});
export type ActionCallBody = z.infer<typeof ActionCallBodySchema>;
