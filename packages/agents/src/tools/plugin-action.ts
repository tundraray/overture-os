import {
  type CalledAction,
  PLUGIN_ACTION_TOOL_PREFIX,
  type PluginAction,
  pluginServer,
  type ToolPair,
} from '@overture-os/contracts';
import { z } from 'zod';

/** The action of a shipped plugin behind a tool. */
export interface ListedAction {
  readonly declared: PluginAction;
  /** What a call of the action keeps of it. */
  readonly called: CalledAction;
}

/**
 * The exact value a conversation's permission of the call is for, as the action declares it; `undefined` — the
 * permission is for any call of the action.
 */
export function grantedCommand(
  { grantBy }: Pick<PluginAction, 'grantBy'>,
  args: unknown,
): string | undefined {
  if (grantBy === undefined) return undefined;
  return z.object({ [grantBy]: z.string() }).parse(args)[grantBy];
}

/** The pair a plugin's action is known by to permissions and the audit, read from its tool name; `null` — another tool. */
export function pluginActionPair(toolName: string): ToolPair | null {
  if (!toolName.startsWith(PLUGIN_ACTION_TOOL_PREFIX)) return null;
  // A plugin's key holds no double underscore, an action's name may.
  const [key, ...action] = toolName
    .slice(PLUGIN_ACTION_TOOL_PREFIX.length)
    .split('__');
  const name = action.join('__');
  return key === undefined || key === '' || name === ''
    ? null
    : { server: pluginServer(key), tool: name };
}
