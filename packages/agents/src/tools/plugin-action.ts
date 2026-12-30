import {
  type CalledAction,
  type PluginAction,
  type PluginKey,
  pluginServer,
  type ToolPair,
} from '@overture-os/contracts';

/** The action of a shipped plugin behind a tool. */
export interface ListedAction {
  readonly declared: PluginAction;
  /** What a call of the action keeps of it. */
  readonly called: CalledAction;
}

const NAME_PREFIX = 'plugin__';

/** The tool name of a plugin's action: no MCP tool and no tool of the platform has such a name. */
export function pluginActionToolName(key: PluginKey, action: string): string {
  return `${NAME_PREFIX}${key}__${action}`;
}

/** The pair a plugin's action is known by to permissions and the audit, read from its tool name; `null` — another tool. */
export function pluginActionPair(toolName: string): ToolPair | null {
  if (!toolName.startsWith(NAME_PREFIX)) return null;
  // A plugin's key holds no double underscore, an action's name may.
  const [key, ...action] = toolName.slice(NAME_PREFIX.length).split('__');
  const name = action.join('__');
  return key === undefined || key === '' || name === ''
    ? null
    : { server: pluginServer(key), tool: name };
}
